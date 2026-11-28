// サロン予約の共通部品。状態遷移、冪等キー、確定時のリマインダ、通知の文面と送信。
// 時刻: starts_at などの出来事の時刻は UTC の ISO（Z）、updated_at だけ JST（Z なし）。
import type { Context } from 'hono';
import { db, sql } from 'void/db';
import { DEFAULT_REMINDER_HOURS_BEFORE } from './availability';
import { pushToFriend } from './push';

export type BookingStatus = 'requested' | 'confirmed' | 'rejected' | 'expired' | 'cancelled' | 'completed' | 'no_show';
export type BookingAction = 'approve' | 'reject' | 'expire' | 'cancel' | 'complete' | 'no_show';

export const BOOKING_ACTIONS: readonly BookingAction[] = ['approve', 'reject', 'expire', 'cancel', 'complete', 'no_show'];
/** LIFF の冪等キーの有効期限（分） */
export const IDEMPOTENCY_TTL_MINUTES = 5;
/** requested のまま返事が無ければ期限切れにするまでの時間 */
export const REQUEST_TTL_HOURS = 24;
/** リマインダを諦めるまでの試行回数 */
export const REMINDER_MAX_RETRY = 3;
/** 予約一覧などの中で JST に直す差 */
const JST_OFFSET_MS = 9 * 3600_000;

const TRANSITIONS: Record<BookingStatus, Partial<Record<BookingAction, BookingStatus>>> = {
  requested: { approve: 'confirmed', reject: 'rejected', expire: 'expired' },
  confirmed: { cancel: 'cancelled', no_show: 'no_show', complete: 'completed' },
  rejected: {},
  expired: {},
  cancelled: {},
  completed: {},
  no_show: {},
};

/** 次の状態。遷移できなければ null */
export function nextBookingStatus(from: BookingStatus, action: string): BookingStatus | null {
  return (TRANSITIONS[from] as Record<string, BookingStatus | undefined>)[action] ?? null;
}

/** 本文を JSON として読む。壊れていれば null（ルートは必須項目の検査で 400 を返す） */
export async function readJsonBody(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** waitUntil に渡す。実行コンテキストの外（テストの直呼びなど）ではその場で待つ */
export async function runInBackground(c: Context, task: Promise<unknown>): Promise<void> {
  const safe = task.catch((error) => console.error('[booking] background task failed', error));
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    await safe;
  }
}

export function startsAtJst(utcIso: string): string {
  const jst = new Date(new Date(utcIso).getTime() + JST_OFFSET_MS).toISOString();
  return `${jst.slice(0, 10)} ${jst.slice(11, 16)}`;
}

// ─── 冪等キー ───────────────────────────────────────────────────────────────

/** 同じ caller（アカウント + 友だち）の、期限内の保存済み応答 */
export async function findIdempotencyResponse(input: {
  key: string;
  lineAccountId: string;
  friendId: string;
  now: Date;
}): Promise<{ status: number; body: unknown } | null> {
  const row = await db.get<{ response_status: number; response_body: string; expires_at: string }>(sql`
    SELECT response_status, response_body, expires_at FROM booking_idempotency_keys
     WHERE key = ${input.key} AND line_account_id = ${input.lineAccountId} AND friend_id = ${input.friendId}`);
  if (!row || new Date(row.expires_at) <= input.now) return null;
  return { status: row.response_status, body: JSON.parse(row.response_body) };
}

/**
 * 応答を保存する。同じ key の行があれば何もしない（ON CONFLICT DO NOTHING。
 * 別の caller が同じ key を使うと、その応答は保存されない）。
 */
export async function saveIdempotencyResponse(input: {
  key: string;
  lineAccountId: string;
  friendId: string;
  status: number;
  body: unknown;
  now: Date;
}): Promise<void> {
  const expiresAt = new Date(input.now.getTime() + IDEMPOTENCY_TTL_MINUTES * 60_000).toISOString();
  await db.run(sql`
    INSERT INTO booking_idempotency_keys (key, line_account_id, friend_id, response_status, response_body, expires_at)
    VALUES (${input.key}, ${input.lineAccountId}, ${input.friendId}, ${input.status}, ${JSON.stringify(input.body)}, ${expiresAt})
    ON CONFLICT(key) DO NOTHING`);
}

export async function purgeExpiredIdempotency(now: Date): Promise<number> {
  const result = await db.run(sql`DELETE FROM booking_idempotency_keys WHERE expires_at <= ${now.toISOString()}`);
  return result.meta?.changes ?? 0;
}

// ─── 確定のリマインダ ───────────────────────────────────────────────────────

/** 前日（開始 − 24 時間）と当日（開始 − N 時間、既定 2）を作る。過去になるものは作らない */
export async function insertConfirmationReminders(input: {
  bookingId: string;
  startsAt: Date;
  now: Date;
  reminderHoursBefore?: number;
}): Promise<number> {
  const hours = input.reminderHoursBefore ?? DEFAULT_REMINDER_HOURS_BEFORE;
  const items: Array<{ kind: 'day_before' | 'hours_before'; at: Date }> = [
    { kind: 'day_before', at: new Date(input.startsAt.getTime() - 86400_000) },
    { kind: 'hours_before', at: new Date(input.startsAt.getTime() - hours * 3600_000) },
  ];
  let inserted = 0;
  for (const item of items) {
    if (item.at <= input.now) continue;
    await db.run(sql`
      INSERT INTO booking_reminders (id, booking_id, kind, scheduled_at)
      VALUES (${crypto.randomUUID()}, ${input.bookingId}, ${item.kind}, ${item.at.toISOString()})`);
    inserted++;
  }
  return inserted;
}

// ─── 通知 ───────────────────────────────────────────────────────────────────

export type BookingNotificationKind = 'requested' | 'approved' | 'rejected' | 'expired' | 'day_before' | 'hours_before';

export function renderBookingNotification(
  kind: BookingNotificationKind,
  ctx: { menuName: string; staffName: string; startsAtJst: string; hoursBefore: number },
): string {
  const detail = `\nメニュー: ${ctx.menuName}\n担当: ${ctx.staffName}\n日時: ${ctx.startsAtJst}`;
  switch (kind) {
    case 'requested':
      return `予約リクエストを受け付けました。${detail}\n\nお店からの返信をお待ちください。`;
    case 'approved':
      return `予約が確定しました。${detail}\n\n変更・キャンセルはお店に直接ご連絡ください。`;
    case 'rejected':
      return `申し訳ありません、ご希望の枠でお取りできませんでした。\n別の日時で再度お試しください。`;
    case 'expired':
      return `予約リクエストが 24 時間返信が無かったため、期限切れになりました。${detail}`;
    case 'day_before':
      return `明日のご予約のお知らせです。${detail}`;
    case 'hours_before':
      return `本日のご予約まであと ${ctx.hoursBefore} 時間です。${detail}`;
  }
}

export interface BookingNotifyRow {
  friend_id: string;
  line_user_id: string;
  line_account_id: string;
  starts_at: string;
  menu_name: string;
  staff_name: string;
}

/** 通知に要る予約の中身 */
export async function loadBookingNotifyRow(bookingId: string): Promise<BookingNotifyRow | null> {
  return (
    (await db.get<BookingNotifyRow>(sql`
      SELECT b.friend_id, f.line_user_id, b.line_account_id, b.starts_at,
             m.name AS menu_name, s.display_name AS staff_name
        FROM bookings b
        INNER JOIN menus m ON m.id = b.menu_id
        INNER JOIN staff s ON s.id = b.staff_id
        INNER JOIN friends f ON f.id = b.friend_id
       WHERE b.id = ${bookingId}`)) ?? null
  );
}

/**
 * 友だちに通知を push する。送信元は予約の line_account_id のアカウント。
 * sendAndLog を通すので messages_log に source='booking' で残る。
 */
export async function sendBookingNotification(
  row: BookingNotifyRow,
  kind: BookingNotificationKind,
  options: { hoursBefore?: number; retryKey?: string } = {},
): Promise<void> {
  const text = renderBookingNotification(kind, {
    menuName: row.menu_name,
    staffName: row.staff_name,
    startsAtJst: startsAtJst(row.starts_at),
    hoursBefore: options.hoursBefore ?? 0,
  });
  await pushToFriend(
    { id: row.friend_id, lineUserId: row.line_user_id, lineAccountId: row.line_account_id },
    [{ type: 'text', text }],
    { source: 'booking', lineAccountId: row.line_account_id, retryKey: options.retryKey },
  );
}

export async function notifyForBooking(bookingId: string, kind: 'requested' | 'approved' | 'rejected'): Promise<void> {
  const row = await loadBookingNotifyRow(bookingId);
  if (row) await sendBookingNotification(row, kind);
}

// ─── スタッフとメニュー ─────────────────────────────────────────────────────

/** スタッフがそのアカウントの未削除のスタッフか */
export async function staffInAccount(staffId: string, accountId: string): Promise<boolean> {
  const row = await db.get<{ ok: number }>(sql`
    SELECT 1 AS ok FROM staff WHERE id = ${staffId} AND line_account_id = ${accountId} AND deleted_at IS NULL`);
  return Boolean(row?.ok);
}

/** メニューを提供するスタッフ（LIFF と管理の両方） */
export async function listMenuStaff(accountId: string, menuId: string): Promise<Record<string, unknown>[]> {
  return db.all<Record<string, unknown>>(sql`
    SELECT s.id, s.display_name, s.role, s.profile_image_url, s.bio, s.is_designation_optional,
           COALESCE(sm.override_price, m.base_price) AS price,
           COALESCE(sm.override_duration_minutes, m.duration_minutes) AS duration_minutes
      FROM staff s
      INNER JOIN staff_menus sm ON sm.staff_id = s.id AND sm.menu_id = ${menuId} AND sm.is_offered = 1
      INNER JOIN menus m ON m.id = ${menuId}
     WHERE s.line_account_id = ${accountId} AND s.is_active = 1 AND s.deleted_at IS NULL
     ORDER BY s.is_designation_optional DESC, s.sort_order ASC, s.id ASC`);
}

/** メニューと、そのスタッフでの所要時間・料金（提供していなければ is_offered が 1 でない） */
export async function loadOfferedMenu(accountId: string, menuId: string, staffId: string) {
  return db.get<{ buffer_after_minutes: number; auto_tag_id: string | null; dur: number; price: number; is_offered: number | null }>(sql`
    SELECT m.buffer_after_minutes, m.auto_tag_id,
           COALESCE(sm.override_duration_minutes, m.duration_minutes) AS dur,
           COALESCE(sm.override_price, m.base_price) AS price,
           sm.is_offered
      FROM menus m
      LEFT JOIN staff_menus sm ON sm.menu_id = m.id AND sm.staff_id = ${staffId}
     WHERE m.id = ${menuId} AND m.line_account_id = ${accountId} AND m.deleted_at IS NULL AND m.is_active = 1`);
}

/**
 * 重なりの検査と INSERT を1文にする（INSERT ... SELECT ... WHERE NOT EXISTS）。
 * 同じスタッフの requested・confirmed で時間が重なる行があれば入れない。入れたら true
 */
export async function insertBookingIfFree(input: {
  id: string;
  lineAccountId: string;
  friendId: string;
  staffId: string;
  menuId: string;
  startsAt: Date;
  endsAt: Date;
  blockEndsAt: Date;
  status: 'requested' | 'confirmed';
  customerNote: string | null;
  price: number;
  requestedAt: string;
  decidedAt: string | null;
}): Promise<boolean> {
  const startsAt = input.startsAt.toISOString();
  const blockEndsAt = input.blockEndsAt.toISOString();
  const result = await db.run(sql`
    INSERT INTO bookings
      (id, line_account_id, friend_id, staff_id, menu_id, starts_at, ends_at, block_ends_at, status,
       customer_note, price_at_booking, requested_at, decided_at)
    SELECT ${input.id}, ${input.lineAccountId}, ${input.friendId}, ${input.staffId}, ${input.menuId},
           ${startsAt}, ${input.endsAt.toISOString()}, ${blockEndsAt}, ${input.status},
           ${input.customerNote}, ${input.price}, ${input.requestedAt}, ${input.decidedAt}
     WHERE NOT EXISTS (
       SELECT 1 FROM bookings
        WHERE staff_id = ${input.staffId} AND status IN ('requested','confirmed')
          AND starts_at < ${blockEndsAt} AND block_ends_at > ${startsAt})`);
  return (result.meta?.changes ?? 0) > 0;
}

/** 文字列の項目か。空文字は無いものとする */
export function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
