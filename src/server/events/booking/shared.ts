// イベント予約の共通の型・定数・状態遷移・識別キー。時刻の列（starts_at、requested_at、decided_at、cancelled_at、
// expires_at、予約まわりの updated_at）は UTC の ISO（Z 付き）で書く（line-harness-oss と同じ。既存の行と比べるため）。
// events の created_at などは列の既定値（JST）。
import { db, sql } from 'void/db';

export type EventBookingStatus = 'requested' | 'confirmed' | 'rejected' | 'cancelled' | 'expired' | 'no_show' | 'attended';
export type EventBookingAction = 'confirm' | 'reject' | 'expire' | 'cancel' | 'mark_attended' | 'mark_no_show';
export type EventReminderKind = 'day_before' | 'hours_before';
export type EventTargetType = 'single' | 'multi-account-dedup';

export const EVENT_NAME_MAX = 255;
export const EVENT_DESCRIPTION_MAX = 20000;
export const MESSAGE_EXTRA_MAX = 2000;
export const CUSTOMER_NOTE_MAX = 5000;
export const REQUESTED_EXPIRE_HOURS = 24;
export const REMINDER_MAX_RETRY = 3;
export const EVENT_IDEMPOTENCY_TTL_MINUTES = 60 * 24;

const TRANSITIONS: Record<EventBookingStatus, Partial<Record<EventBookingAction, EventBookingStatus>>> = {
  requested: { confirm: 'confirmed', reject: 'rejected', expire: 'expired', cancel: 'cancelled' },
  confirmed: { cancel: 'cancelled', mark_attended: 'attended', mark_no_show: 'no_show' },
  rejected: {},
  expired: {},
  cancelled: {},
  attended: {},
  no_show: {},
};

export function canTransition(from: string, action: EventBookingAction): boolean {
  return TRANSITIONS[from as EventBookingStatus]?.[action] !== undefined;
}

export function nextStatus(from: string, action: EventBookingAction): EventBookingStatus {
  const next = TRANSITIONS[from as EventBookingStatus]?.[action];
  if (!next) throw new Error(`Invalid transition: ${from} via ${action}`);
  return next;
}

/**
 * 同じ人を見分けるキー（一斉配信の重複除外と同じ式）。
 * プロフィール画像の URL の利用者ごとの部分 > `uid:<user_id>` > `solo:<friend.id>` の順。
 */
export function computeIdentityKey(friend: { id: string; user_id: string | null; picture_url: string | null }): string {
  const pic = friend.picture_url;
  if (pic) {
    if (pic.startsWith('https://sprofile.line-scdn.net/')) {
      const token = pic.substring(41, 121);
      if (token) return token;
    } else if (pic.startsWith('https://profile.line-scdn.net/')) {
      const token = pic.substring(40, 120);
      if (token) return token;
    }
  }
  if (friend.user_id) return `uid:${friend.user_id}`;
  return `solo:${friend.id}`;
}

const JST_OFFSET_MS = 9 * 3600_000;

/** 通知の日時の表示（`YYYY-MM-DD HH:MM`、JST） */
export function startsAtJst(utcIso: string): string {
  const jst = new Date(new Date(utcIso).getTime() + JST_OFFSET_MS).toISOString();
  return `${jst.slice(0, 10)} ${jst.slice(11, 16)}`;
}

/** 今の時刻（UTC の ISO、Z 付き） */
export function utcNow(): string {
  return new Date().toISOString();
}

/** イベントの所有の条件。`single` は line_account_id、`multi-account-dedup` は account_ids に含まれるか */
export function ownedByAccountSql(accountId: string) {
  return sql`(
    (target_type = 'single' AND line_account_id = ${accountId})
    OR (target_type = 'multi-account-dedup' AND EXISTS (SELECT 1 FROM json_each(account_ids) WHERE value = ${accountId}))
  )`;
}

/** そのアカウントが扱える、削除されていないイベントか */
export async function ownsEvent(eventId: string, accountId: string): Promise<boolean> {
  const row = await db.get<{ id: string }>(sql`
    SELECT id FROM events WHERE id = ${eventId} AND deleted_at IS NULL AND ${ownedByAccountSql(accountId)}`);
  return Boolean(row);
}

export type Row = Record<string, unknown>;

export function hasKey(body: Row, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

/** 本文を JSON として読む。読めないか object でなければ空の object */
export async function readJsonObject(req: { json(): Promise<unknown> }): Promise<Row> {
  const body = await req.json().catch(() => ({}));
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Row) : {};
}
