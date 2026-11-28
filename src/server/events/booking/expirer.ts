// 承認待ちのまま 24 時間たったイベント予約を expired にする。
// 6 時間ごと（0 */6）だけで走る。通知は送らない（サロン予約の期限切れは送る）。
// 条件付き UPDATE（status = 'requested'）なので、管理画面の承認や2つの cron と重なっても1回だけ。
import { db, sql } from 'void/db';
import type { JobContext } from '../../jobs/context';
import { purgeExpiredEventIdempotency } from './idempotency';
import { REQUESTED_EXPIRE_HOURS } from './shared';

export async function runEventBookingExpirer(ctx: Pick<JobContext, 'now' | 'logger'>): Promise<{ expired: number; idempotencyPurged: number }> {
  const nowIso = ctx.now.toISOString();
  const cutoff = new Date(ctx.now.getTime() - REQUESTED_EXPIRE_HOURS * 3600_000).toISOString();
  const stale = await db.all<{ id: string }>(sql`
    SELECT id FROM event_bookings WHERE status = 'requested' AND requested_at < ${cutoff} LIMIT 200`);
  let expired = 0;
  for (const row of stale) {
    const updated = await db.run(sql`
      UPDATE event_bookings SET status = 'expired', decided_at = ${nowIso}, updated_at = ${nowIso}
       WHERE id = ${row.id} AND status = 'requested'`);
    if ((updated.meta?.changes ?? 0) === 0) continue;
    await db.run(sql`
      UPDATE event_booking_reminders SET status = 'cancelled'
       WHERE booking_id = ${row.id} AND status IN ('pending','failed')`);
    expired++;
  }
  const idempotencyPurged = await purgeExpiredEventIdempotency(ctx.now);
  if (expired + idempotencyPurged > 0) ctx.logger.info(`[event-expirer] expired=${expired} purged=${idempotencyPurged}`);
  return { expired, idempotencyPurged };
}
