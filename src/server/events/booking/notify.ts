// イベント予約の通知。pushToFriend（sendAndLog）で送り、messages_log に source='event_booking' で残す。
// 送信元は予約の line_account_id のアカウント。
import { db, sql } from 'void/db';
import { pushToFriend } from '../../booking/push';
import { startsAtJst } from './shared';

export type EventNotificationKind =
  | 'received_pending'
  | 'received_confirmed'
  | 'confirmed'
  | 'rejected'
  | 'cancelled_by_admin'
  | 'reminder_day_before'
  | 'reminder_hours_before';

export interface EventNotificationContext {
  eventName: string;
  startsAtJst: string;
  venueName?: string | null;
  venueUrl?: string | null;
  hoursBefore?: number;
  /** 確定の通知の末尾に足す文 */
  confirmationExtra?: string | null;
  /** リマインダの末尾に足す文 */
  reminderExtra?: string | null;
}

export const EVENT_NOTIFICATION_SOURCE = 'event_booking';

function withExtra(base: string, extra: string | null | undefined): string {
  const trimmed = extra?.trim();
  return trimmed ? `${base}\n\n${trimmed}` : base;
}

export function renderEventNotificationText(kind: EventNotificationKind, ctx: EventNotificationContext): string {
  const venue = ctx.venueName ? `\n会場: ${ctx.venueName}` : '';
  const venueUrl = ctx.venueUrl ? `\n${ctx.venueUrl}` : '';
  const detail = `\nイベント: ${ctx.eventName}\n日時: ${ctx.startsAtJst}${venue}${venueUrl}`;
  const confirmed = `イベント予約が確定しました。${detail}\n\n変更・キャンセルは予約履歴画面からお願いします。`;
  switch (kind) {
    case 'received_pending':
      return `イベント申込みを受け付けました。${detail}\n\n運営の承認をお待ちください。`;
    case 'received_confirmed':
    case 'confirmed':
      return withExtra(confirmed, ctx.confirmationExtra);
    case 'rejected':
      return `申し訳ございません、今回のイベント予約はお受けできませんでした。${detail}`;
    case 'cancelled_by_admin':
      return `運営側でイベント予約をキャンセルさせていただきました。${detail}\n\n詳細は LINE にてご連絡ください。`;
    case 'reminder_day_before':
      return withExtra(`【リマインド】明日イベントが開催されます。${detail}`, ctx.reminderExtra);
    case 'reminder_hours_before':
      return withExtra(`【リマインド】まもなくイベント開始です（あと ${ctx.hoursBefore ?? 0} 時間）。${detail}`, ctx.reminderExtra);
  }
}

/** 予約の友だちへ通知する。失敗はログだけ残して握りつぶす（予約の処理を止めない） */
export async function notifyBookingFriend(bookingId: string, kind: EventNotificationKind): Promise<void> {
  try {
    const row = await db.get<{
      event_name: string;
      venue_name: string | null;
      venue_url: string | null;
      confirmation_message_extra: string | null;
      slot_starts_at: string;
      line_account_id: string;
      friend_id: string;
      line_user_id: string;
    }>(sql`
      SELECT e.name AS event_name, e.venue_name, e.venue_url, e.confirmation_message_extra,
             s.starts_at AS slot_starts_at, b.line_account_id, f.id AS friend_id, f.line_user_id
        FROM event_bookings b
        JOIN events e ON e.id = b.event_id
        JOIN event_slots s ON s.id = b.slot_id
        JOIN friends f ON f.id = b.friend_id
       WHERE b.id = ${bookingId}`);
    if (!row) return;
    const text = renderEventNotificationText(kind, {
      eventName: row.event_name,
      startsAtJst: startsAtJst(row.slot_starts_at),
      venueName: row.venue_name,
      venueUrl: row.venue_url,
      confirmationExtra: row.confirmation_message_extra,
    });
    await pushToFriend(
      { id: row.friend_id, lineUserId: row.line_user_id, lineAccountId: row.line_account_id },
      [{ type: 'text', text }],
      { source: EVENT_NOTIFICATION_SOURCE, lineAccountId: row.line_account_id },
    );
  } catch (error) {
    console.error('[event-booking] notify failed', error);
  }
}
