// 友だち登録と継続フォローの節目のマイル。6 時間ごとの cron から呼ぶ。
// engagement_events の id と idempotency_key に追従の起点時刻を入れるので、何度走っても節目ごとに1回。
// ブロックして追加し直すと起点が変わり、継続の節目は数え直しになる。
import { db } from 'void/db';
import type { JobContext } from '../jobs/context';
import { toJstString } from '../time';
import { ensureDefaultMileageProgram } from './events';
import { rawSql } from './raw';

export const FOLLOWING_MILESTONES = [
  { eventType: 'friend_registered', days: 0, name: '友だち登録' },
  { eventType: 'friend_following_7d', days: 7, name: '継続フォロー7日' },
  { eventType: 'friend_following_30d', days: 30, name: '継続フォロー30日' },
  { eventType: 'friend_following_90d', days: 90, name: '継続フォロー90日' },
  { eventType: 'friend_following_180d', days: 180, name: '継続フォロー180日' },
  { eventType: 'friend_following_365d', days: 365, name: '継続フォロー1年' },
] as const;

export interface FollowingMileageResult {
  eventsCreated: number;
  queued: number;
}

export interface FollowingMileageOptions {
  /** 節目ごとに1回で作る上限。1〜2000、既定 1000（cron は 1000 を渡す） */
  limitPerMilestone?: number;
}

export async function enqueueFollowingMileageMilestones(
  ctx: Pick<JobContext, 'now' | 'logger'>,
  options: FollowingMileageOptions = {},
): Promise<FollowingMileageResult> {
  const limit = Math.min(2000, Math.max(1, options.limitPerMilestone ?? 1000));
  const now = toJstString(ctx.now);
  const totals: FollowingMileageResult = { eventsCreated: 0, queued: 0 };
  // engagement_events は program_id で mileage_programs を参照する。bootstrap には行が無い
  await ensureDefaultMileageProgram();

  for (const milestone of FOLLOWING_MILESTONES) {
    const anchor = milestone.days === 0 ? 'f.first_followed_at' : 'f.current_follow_started_at';
    const earnedAt = milestone.days === 0 ? 'f.first_followed_at' : `datetime(f.current_follow_started_at, '+${milestone.days} days')`;
    const eventId = `'loyalty:${milestone.eventType}:' || f.id || ':' || ${anchor}`;
    const sourceId = `f.id || ':${milestone.eventType}:' || ${anchor}`;
    const eligible =
      milestone.days === 0
        ? 'f.first_followed_at IS NOT NULL'
        : `f.current_follow_started_at IS NOT NULL
           AND julianday(?) - julianday(f.current_follow_started_at) >= ${milestone.days}`;
    const binds = milestone.days === 0 ? [now, limit] : [now, now, limit];

    const inserted = await db.run(
      rawSql(
        `INSERT OR IGNORE INTO engagement_events
           (id, program_id, idempotency_key, event_type, source, source_event_id,
            actor_user_id, actor_friend_id, metadata, occurred_at, created_at)
         SELECT ${eventId}, 'default',
                'line_relationship:${milestone.eventType}:' || ${sourceId},
                '${milestone.eventType}', 'line_relationship', ${sourceId},
                f.user_id, f.id,
                json_object('milestoneDays', ${milestone.days}, 'followStartedAt', ${anchor},
                            'subjectKey', ${sourceId}),
                ${earnedAt}, ?
           FROM friends f
          WHERE f.is_following = 1
            AND ${eligible}
            AND NOT EXISTS (SELECT 1 FROM engagement_events ee WHERE ee.id = ${eventId})
          ORDER BY ${anchor} ASC, f.id ASC
          LIMIT ?`,
        binds,
      ),
    );
    totals.eventsCreated += inserted.meta?.changes ?? 0;

    const queued = await db.run(
      rawSql(
        `INSERT OR IGNORE INTO mileage_event_queue
           (engagement_event_id, status, attempts, available_at, created_at, updated_at)
         SELECT ee.id, 'pending', 0, ?, ?, ?
           FROM engagement_events ee
          WHERE ee.event_type = ?
            AND ee.source = 'line_relationship'
            AND NOT EXISTS (SELECT 1 FROM mileage_event_queue q WHERE q.engagement_event_id = ee.id)
          ORDER BY ee.occurred_at ASC, ee.id ASC
          LIMIT ?`,
        [now, now, now, milestone.eventType, limit],
      ),
    );
    totals.queued += queued.meta?.changes ?? 0;
  }
  if (totals.eventsCreated + totals.queued > 0) {
    ctx.logger.info(`[following-mileage] events=${totals.eventsCreated} queued=${totals.queued}`);
  }
  return totals;
}
