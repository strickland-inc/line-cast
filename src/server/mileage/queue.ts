// マイルのキューの処理。5 分ごとの cron から呼ぶ。
// 1件ずつ `pending/failed → processing` の条件付き UPDATE で取るので、cron が重なっても二重に処理しない。
import { db } from 'void/db';
import type { JobContext } from '../jobs/context';
import { toJstString } from '../time';
import type { EngagementEventRow } from './events';
import { rawSql } from './raw';
import { projectMileageEvent, type LegacyMileageClaim } from './rules';

export interface MileageQueueResult {
  claimed: number;
  processed: number;
  failed: number;
  granted: number;
}

export interface ProcessMileageOptions {
  /** 1回に処理する上限。1〜250、既定 100 */
  limit?: number;
}

/** 移行の保留行に入っている available_at。古い処理からは見えないようにする印 */
const LEGACY_MILEAGE_HOLD = '9999-12-31T23:59:59';
const LEGACY_CLAIMS_TABLE = '_line_harness_legacy_mileage_claims';

/**
 * 待っている行動を台帳に反映する。
 * - 10分以上 `processing` の行は `pending` に戻す
 * - `pending`・`failed` で試行が5回未満、`available_at` が来た行を古い順に最大 limit 件
 * - 失敗したら `failed` にし、`attempts×5` 分（上限60分）あとに回す
 */
export async function processPendingMileageEvents(
  ctx: Pick<JobContext, 'now' | 'logger'>,
  options: ProcessMileageOptions = {},
): Promise<MileageQueueResult> {
  const limit = Math.min(250, Math.max(1, options.limit ?? 100));
  const now = toJstString(ctx.now);
  const hasLegacyClaims = !!(await db.get<{ name: string }>(
    rawSql(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [LEGACY_CLAIMS_TABLE]),
  ));
  await db.run(
    rawSql(
      `UPDATE mileage_event_queue
          SET status = 'pending', processing_started_at = NULL, updated_at = ?
        WHERE status = 'processing'
          AND datetime(processing_started_at) < datetime(?, '-10 minutes')`,
      [now, now],
    ),
  );

  const due = await db.all<{ engagement_event_id: string }>(
    rawSql(
      `SELECT q.engagement_event_id
         FROM mileage_event_queue q
        WHERE q.status IN ('pending','failed')
          AND q.attempts < 5
          AND (datetime(q.available_at) <= datetime(?)
               ${
                 hasLegacyClaims
                   ? `OR (q.available_at = '${LEGACY_MILEAGE_HOLD}' AND EXISTS (
                 SELECT 1 FROM ${LEGACY_CLAIMS_TABLE} claim WHERE claim.engagement_event_id = q.engagement_event_id))`
                   : ''
               })
        ORDER BY q.created_at ASC, q.engagement_event_id ASC
        LIMIT ?`,
      [now, limit],
    ),
  );

  const result: MileageQueueResult = { claimed: 0, processed: 0, failed: 0, granted: 0 };
  for (const item of due) {
    const claim = await db.run(
      rawSql(
        `UPDATE mileage_event_queue
            SET status = 'processing', attempts = attempts + 1,
                processing_started_at = ?, updated_at = ?, last_error = NULL
          WHERE engagement_event_id = ? AND status IN ('pending','failed')`,
        [now, now, item.engagement_event_id],
      ),
    );
    if ((claim.meta?.changes ?? 0) === 0) continue;
    result.claimed += 1;

    try {
      const event = await db.get<EngagementEventRow>(
        rawSql('SELECT * FROM engagement_events WHERE id = ?', [item.engagement_event_id]),
      );
      if (!event?.actor_friend_id || !event.source_event_id) {
        throw new Error('Queued mileage event has no friend or source event');
      }
      let metadata: Record<string, unknown> = {};
      if (event.metadata) {
        try {
          metadata = JSON.parse(event.metadata) as Record<string, unknown>;
        } catch {
          metadata = {};
        }
      }
      const historicalClaim = hasLegacyClaims
        ? ((await db.get<LegacyMileageClaim>(
            rawSql(
              `SELECT migration_name, mileage_rule_id, rule_snapshot FROM ${LEGACY_CLAIMS_TABLE} WHERE engagement_event_id = ?`,
              [event.id],
            ),
          )) ?? null)
        : null;
      const projection = await projectMileageEvent(
        {
          eventType: event.event_type,
          source: event.source,
          sourceEventId: event.source_event_id,
          friendId: event.actor_friend_id,
          subjectKey: typeof metadata.subjectKey === 'string' ? metadata.subjectKey : null,
          metadata,
          occurredAt: event.occurred_at,
        },
        historicalClaim,
      );
      result.granted += projection.granted.length;
      result.processed += 1;
      await db.run(
        rawSql(
          `UPDATE mileage_event_queue
              SET status = 'processed', processed_at = ?, processing_started_at = NULL,
                  updated_at = ?, last_error = NULL
            WHERE engagement_event_id = ?`,
          [now, now, event.id],
        ),
      );
    } catch (error) {
      result.failed += 1;
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await db.run(
        rawSql(
          `UPDATE mileage_event_queue
              SET status = 'failed', processing_started_at = NULL,
                  available_at = CASE WHEN available_at = '${LEGACY_MILEAGE_HOLD}' THEN available_at
                    ELSE datetime(?, '+' || MIN(attempts * 5, 60) || ' minutes') END,
                  updated_at = ?, last_error = ?
            WHERE engagement_event_id = ?`,
          [now, now, message, item.engagement_event_id],
        ),
      );
    }
  }
  if (result.claimed > 0) {
    ctx.logger.info(`[mileage-queue] processed=${result.processed} failed=${result.failed} granted=${result.granted}`);
  }
  return result;
}
