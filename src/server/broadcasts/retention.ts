// messages_log の保持。
// env の LOG_RETENTION_DAYS（正の整数）を超えた行を R2 に NDJSON で退避してから消す。未設定なら何もしない。
import { messagesLog } from '@schema';
import { asc, db, inArray, lt } from 'void/db';
import type { JobContext, JobFunction } from '../jobs/context';
import { monthStartJst, quotaConfig } from '../platform/quota';

/** D1 の bind 100 個の上限より少なく */
export const RETENTION_BATCH_SIZE = 90;
/** 1 回で最大 900 行。溜まった分は少しずつ減らす */
export const RETENTION_MAX_BATCHES = 10;

export function logRetentionDays(value: string | undefined): number {
  const n = Number((value ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** created_at と同じ形（JST、末尾なし、ミリ秒3桁）。文字列の大小で比べられる */
export function retentionCutoff(now: Date, days: number): string {
  return new Date(now.getTime() + 9 * 3600_000 - days * 86_400_000).toISOString().slice(0, 23);
}

export type RetentionBucket = Pick<R2Bucket, 'put'>;

/**
 * 古い行を退避して消す。月間の上限があるときは、今月の行を消さない（使用量の数え方が月の途中で減るため）。
 * 退避を書けた行だけを消す。落ちても同じ key に書き直すだけ。
 */
export async function runLogRetention(ctx: JobContext, bucket: RetentionBucket): Promise<{ archived: number; batches: number }> {
  const days = logRetentionDays(ctx.env.LOG_RETENTION_DAYS);
  if (days === 0) return { archived: 0, batches: 0 };
  const windowCutoff = retentionCutoff(ctx.now, days);
  const monthStart = monthStartJst(ctx.now);
  const cutoff = quotaConfig().monthlyMessagesMax > 0 && monthStart < windowCutoff ? monthStart : windowCutoff;

  let archived = 0;
  let batches = 0;
  for (let i = 0; i < RETENTION_MAX_BATCHES; i++) {
    const rows = await db
      .select()
      .from(messagesLog)
      .where(lt(messagesLog.createdAt, cutoff))
      .orderBy(asc(messagesLog.createdAt))
      .limit(RETENTION_BATCH_SIZE);
    if (rows.length === 0) break;
    const first = rows[0]!;
    // 退避する形は列名が snake_case
    const ndjson =
      rows
        .map((r) =>
          JSON.stringify({
            id: r.id,
            friend_id: r.friendId,
            direction: r.direction,
            message_type: r.messageType,
            content: r.content,
            broadcast_id: r.broadcastId,
            scenario_step_id: r.scenarioStepId,
            template_id_at_send: r.templateIdAtSend,
            delivery_type: r.deliveryType,
            source: r.source,
            line_account_id: r.lineAccountId,
            created_at: r.createdAt,
          }),
        )
        .join('\n') + '\n';
    await bucket.put(`archive/messages_log/${first.createdAt.slice(0, 10)}/${first.id}.ndjson`, ndjson);
    await db.delete(messagesLog).where(
      inArray(
        messagesLog.id,
        rows.map((r) => r.id),
      ),
    );
    archived += rows.length;
    batches += 1;
    if (rows.length < RETENTION_BATCH_SIZE) break;
  }
  if (archived > 0) ctx.logger.info(`log-retention: archived ${archived} rows in ${batches} batch(es)`);
  return { archived, batches };
}

/** cron に渡す形。R2 の束縛（IMAGES）を受けて JobFunction にする */
export function logRetentionJob(bucket: RetentionBucket): JobFunction {
  return (ctx) => runLogRetention(ctx, bucket);
}
