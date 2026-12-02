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

export function startsAtJst(utcIso: string): string {
  const jst = new Date(new Date(utcIso).getTime() + JST_OFFSET_MS).toISOString();
  return `${jst.slice(0, 10)} ${jst.slice(11, 16)}`;
}

export function utcNow(): string {
  return new Date().toISOString();
}

export function ownedByAccountSql(accountId: string) {
  return sql`(
    (target_type = 'single' AND line_account_id = ${accountId})
    OR (target_type = 'multi-account-dedup' AND EXISTS (SELECT 1 FROM json_each(account_ids) WHERE value = ${accountId}))
  )`;
}

export async function ownsEvent(eventId: string, accountId: string): Promise<boolean> {
  const row = await db.get<{ id: string }>(sql`
    SELECT id FROM events WHERE id = ${eventId} AND deleted_at IS NULL AND ${ownedByAccountSql(accountId)}`);
  return Boolean(row);
}

export type Row = Record<string, unknown>;

export function hasKey(body: Row, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

export async function readJsonObject(req: { json(): Promise<unknown> }): Promise<Row> {
  const body = await req.json().catch(() => ({}));
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Row) : {};
}
