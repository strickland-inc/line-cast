// イベント予約のリマインダ。
// - 前日は「開始日（JST）の前日 18:00 JST」、N 時間前は開始の N 時間前。過去になるものは作らない
// - cron（*/5 と 0 */6 の両方）は、送る前に retry_count の条件付き UPDATE で行を確保する。
//   2つの cron が同じ行を読んでも、確保できた1つだけが送る。retry key は行の id（LINE 側でも二重にならない）
import { db, sql } from 'void/db';
import type { JobContext } from '../../jobs/context';
import { pushToFriend } from '../../booking/push';
import { EVENT_NOTIFICATION_SOURCE, renderEventNotificationText } from './notify';
import { REMINDER_MAX_RETRY, startsAtJst, type EventReminderKind } from './shared';

const JST_OFFSET_MS = 9 * 3600_000;

export interface ComputedReminder {
  kind: EventReminderKind;
  /** UTC の ISO（Z） */
  scheduled_at: string;
}

export function computeRemindersForBooking(input: {
  starts_at_utc: string;
  reminder_day_before_enabled: boolean;
  reminder_hours_before: number | null;
  now?: Date;
}): ComputedReminder[] {
  const out: ComputedReminder[] = [];
  const startMs = new Date(input.starts_at_utc).getTime();
  const nowMs = (input.now ?? new Date()).getTime();
  if (input.reminder_day_before_enabled) {
    const startJst = new Date(startMs + JST_OFFSET_MS);
    // 前日 18:00 JST = 前日 09:00 UTC
    const dayBefore = Date.UTC(startJst.getUTCFullYear(), startJst.getUTCMonth(), startJst.getUTCDate() - 1, 9, 0, 0);
    if (dayBefore > nowMs) out.push({ kind: 'day_before', scheduled_at: new Date(dayBefore).toISOString() });
  }
  if (input.reminder_hours_before != null && input.reminder_hours_before > 0) {
    const at = startMs - input.reminder_hours_before * 3600_000;
    if (at > nowMs) out.push({ kind: 'hours_before', scheduled_at: new Date(at).toISOString() });
  }
  return out;
}

export async function insertRemindersForBooking(bookingId: string, reminders: ComputedReminder[]): Promise<void> {
  for (const r of reminders) {
    await db.run(sql`
      INSERT INTO event_booking_reminders (id, booking_id, kind, scheduled_at, status, retry_count)
      VALUES (${crypto.randomUUID()}, ${bookingId}, ${r.kind}, ${r.scheduled_at}, 'pending', 0)`);
  }
}

/** 未送信（pending と再試行待ちの failed）のリマインダを取り消す */
export async function cancelPendingRemindersFor(bookingId: string): Promise<void> {
  await db.run(sql`
    UPDATE event_booking_reminders SET status = 'cancelled'
     WHERE booking_id = ${bookingId} AND status IN ('pending','failed')`);
}

/** confirmed にしたときのリマインダを、イベントの設定と枠の開始時刻から作る */
export async function scheduleRemindersForConfirmed(bookingId: string): Promise<void> {
  const row = await db.get<{ starts_at: string; reminder_day_before_enabled: number; reminder_hours_before: number | null }>(sql`
    SELECT s.starts_at, e.reminder_day_before_enabled, e.reminder_hours_before
      FROM event_bookings b
      JOIN event_slots s ON s.id = b.slot_id
      JOIN events e ON e.id = b.event_id
     WHERE b.id = ${bookingId}`);
  if (!row) return;
  await insertRemindersForBooking(
    bookingId,
    computeRemindersForBooking({
      starts_at_utc: row.starts_at,
      reminder_day_before_enabled: row.reminder_day_before_enabled === 1,
      reminder_hours_before: row.reminder_hours_before,
    }),
  );
}

async function rebuild(bookingIds: string[]): Promise<void> {
  for (const id of bookingIds) {
    await cancelPendingRemindersFor(id);
    await scheduleRemindersForConfirmed(id);
  }
}

/** イベントのリマインダ設定が変わったとき、confirmed の予約のリマインダを作り直す */
export async function rebuildRemindersForEvent(eventId: string): Promise<void> {
  const rows = await db.all<{ id: string }>(sql`SELECT id FROM event_bookings WHERE event_id = ${eventId} AND status = 'confirmed'`);
  await rebuild(rows.map((r) => r.id));
}

/** 枠の開始時刻が変わったとき、その枠の confirmed の予約のリマインダを作り直す */
export async function rebuildRemindersForSlot(slotId: string): Promise<void> {
  const rows = await db.all<{ id: string }>(sql`SELECT id FROM event_bookings WHERE slot_id = ${slotId} AND status = 'confirmed'`);
  await rebuild(rows.map((r) => r.id));
}

interface DueReminder {
  id: string;
  booking_id: string;
  kind: EventReminderKind;
  retry_count: number;
  event_name: string;
  venue_name: string | null;
  venue_url: string | null;
  reminder_message_extra: string | null;
  reminder_hours_before: number | null;
  starts_at: string;
  line_account_id: string;
  friend_id: string;
  line_user_id: string;
}

// 期限の来たリマインダを送る。5 分ごとと 6 時間ごとの両方で走る。
// 対象は pending と failed、scheduled_at が過ぎ、予約が confirmed で、枠がまだ始まっていないもの（100件まで）。
// 失敗は failed、3回目の失敗で failed_permanent。
export async function processDueEventReminders(ctx: Pick<JobContext, 'now' | 'logger'>): Promise<{ sent: number; failed: number }> {
  const nowIso = ctx.now.toISOString();
  const due = await db.all<DueReminder>(sql`
    SELECT r.id, r.booking_id, r.kind, r.retry_count,
           e.name AS event_name, e.venue_name, e.venue_url, e.reminder_message_extra, e.reminder_hours_before,
           s.starts_at, b.line_account_id, f.id AS friend_id, f.line_user_id
      FROM event_booking_reminders r
      INNER JOIN event_bookings b ON b.id = r.booking_id
      INNER JOIN events e ON e.id = b.event_id
      INNER JOIN event_slots s ON s.id = b.slot_id
      INNER JOIN line_accounts la ON la.id = b.line_account_id
      INNER JOIN friends f ON f.id = b.friend_id
     WHERE r.status IN ('pending','failed')
       AND r.scheduled_at <= ${nowIso}
       AND b.status = 'confirmed'
       AND s.starts_at > ${nowIso}
     LIMIT 100`);

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    // retry_count を確保の印に使う。同じ行を読んだ別の cron は 0 行になって飛ばす
    const claim = await db.run(sql`
      UPDATE event_booking_reminders SET retry_count = retry_count + 1
       WHERE id = ${row.id} AND retry_count = ${row.retry_count} AND status IN ('pending','failed')`);
    if ((claim.meta?.changes ?? 0) === 0) continue;
    const attempt = row.retry_count + 1;
    try {
      const text = renderEventNotificationText(row.kind === 'day_before' ? 'reminder_day_before' : 'reminder_hours_before', {
        eventName: row.event_name,
        startsAtJst: startsAtJst(row.starts_at),
        venueName: row.venue_name,
        venueUrl: row.venue_url,
        hoursBefore: row.reminder_hours_before ?? 0,
        reminderExtra: row.reminder_message_extra,
      });
      await pushToFriend(
        { id: row.friend_id, lineUserId: row.line_user_id, lineAccountId: row.line_account_id },
        [{ type: 'text', text }],
        { source: EVENT_NOTIFICATION_SOURCE, lineAccountId: row.line_account_id, retryKey: row.id },
      );
      await db.run(sql`UPDATE event_booking_reminders SET status = 'sent', sent_at = ${nowIso} WHERE id = ${row.id}`);
      sent++;
    } catch (error) {
      const status = attempt >= REMINDER_MAX_RETRY ? 'failed_permanent' : 'failed';
      const message = error instanceof Error ? error.message : String(error);
      await db.run(sql`UPDATE event_booking_reminders SET status = ${status}, last_error = ${message} WHERE id = ${row.id}`);
      ctx.logger.warn(`[event-reminders] ${row.id} failed: ${message}`);
      failed++;
    }
  }
  if (sent + failed > 0) ctx.logger.info(`[event-reminders] sent=${sent} failed=${failed}`);
  return { sent, failed };
}
