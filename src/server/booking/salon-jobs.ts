import { db, sql } from 'void/db';
import type { JobContext } from '../jobs/context';
import { DEFAULT_REMINDER_HOURS_BEFORE } from './availability';
import {
  purgeExpiredIdempotency,
  REMINDER_MAX_RETRY,
  REQUEST_TTL_HOURS,
  sendBookingNotification,
  type BookingNotifyRow,
} from './salon-common';

const CLAIM_LEASE_MS = 10 * 60_000;

interface DueReminderRow extends BookingNotifyRow {
  id: string;
  scheduled_at: string;
  kind: 'day_before' | 'hours_before';
  retry_count: number;
}

export async function processDueReminders(ctx: JobContext): Promise<{ sent: number; failed: number; skipped: number }> {
  const nowIso = ctx.now.toISOString();
  const due = await db.all<DueReminderRow>(sql`
    SELECT r.id, r.kind, r.retry_count, r.scheduled_at, b.friend_id, f.line_user_id, b.line_account_id, b.starts_at,
           m.name AS menu_name, s.display_name AS staff_name
      FROM booking_reminders r
      INNER JOIN bookings b ON b.id = r.booking_id
      INNER JOIN menus m ON m.id = b.menu_id
      INNER JOIN staff s ON s.id = b.staff_id
      INNER JOIN line_accounts la ON la.id = b.line_account_id
      INNER JOIN friends f ON f.id = b.friend_id
     WHERE r.status IN ('pending','failed')
       AND r.retry_count < ${REMINDER_MAX_RETRY}
       AND r.scheduled_at <= ${nowIso}
       AND b.status = 'confirmed'
       AND b.starts_at > ${nowIso}
     ORDER BY r.scheduled_at ASC
     LIMIT 100`);

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of due) {
    const leaseUntil = new Date(ctx.now.getTime() + CLAIM_LEASE_MS).toISOString();
    const claim = await db.run(sql`
      UPDATE booking_reminders SET scheduled_at = ${leaseUntil}
       WHERE id = ${row.id} AND status IN ('pending','failed') AND scheduled_at = ${row.scheduled_at}`);
    if ((claim.meta?.changes ?? 0) === 0) {
      skipped++;
      continue;
    }
    const attempt = row.retry_count + 1;
    try {
      await sendBookingNotification(row, row.kind, { hoursBefore: DEFAULT_REMINDER_HOURS_BEFORE, retryKey: row.id });
      await db.run(sql`
        UPDATE booking_reminders SET status = 'sent', sent_at = ${nowIso}, last_error = NULL, scheduled_at = ${row.scheduled_at}
         WHERE id = ${row.id}`);
      sent++;
    } catch (error) {
      const status = attempt >= REMINDER_MAX_RETRY ? 'failed_permanent' : 'failed';
      const message = error instanceof Error ? error.message : String(error);
      await db.run(sql`
        UPDATE booking_reminders
           SET status = ${status}, retry_count = ${attempt}, last_error = ${message.slice(0, 1000)}, scheduled_at = ${row.scheduled_at}
         WHERE id = ${row.id}`);
      ctx.logger.warn(`[booking] reminder ${row.id} failed (attempt ${attempt})`, message);
      failed++;
    }
  }
  if (sent + failed > 0) ctx.logger.info(`[booking] reminders sent=${sent} failed=${failed} skipped=${skipped}`);
  return { sent, failed, skipped };
}

export async function runExpirer(ctx: JobContext): Promise<{ expired: number; idempotencyPurged: number }> {
  const cutoff = new Date(ctx.now.getTime() - REQUEST_TTL_HOURS * 3600_000).toISOString();
  const stale = await db.all<BookingNotifyRow & { id: string }>(sql`
    SELECT b.id, b.friend_id, f.line_user_id, b.line_account_id, b.starts_at,
           m.name AS menu_name, s.display_name AS staff_name
      FROM bookings b
      INNER JOIN menus m ON m.id = b.menu_id
      INNER JOIN staff s ON s.id = b.staff_id
      INNER JOIN line_accounts la ON la.id = b.line_account_id
      INNER JOIN friends f ON f.id = b.friend_id
     WHERE b.status = 'requested' AND b.requested_at < ${cutoff}
     LIMIT 200`);

  let expired = 0;
  for (const row of stale) {
    const updated = await db.run(sql`
      UPDATE bookings SET status = 'expired', decided_at = ${ctx.now.toISOString()},
                          updated_at = strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours')
       WHERE id = ${row.id} AND status = 'requested'`);
    if ((updated.meta?.changes ?? 0) === 0) continue;
    await db.run(sql`UPDATE booking_reminders SET status = 'cancelled' WHERE booking_id = ${row.id} AND status IN ('pending','failed')`);
    try {
      await sendBookingNotification(row, 'expired', { retryKey: row.id });
    } catch (error) {
      ctx.logger.warn(`[booking] expiry notice for ${row.id} failed`, error);
    }
    expired++;
  }
  const idempotencyPurged = await purgeExpiredIdempotency(ctx.now);
  if (expired + idempotencyPurged > 0) ctx.logger.info(`[booking] expired=${expired} idempotencyPurged=${idempotencyPurged}`);
  return { expired, idempotencyPurged };
}
