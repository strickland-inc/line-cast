// サロン予約の LIFF の API（/api/liff/booking/*）。応答は {success} で包まない素の JSON。
// アカウントは query の liffId で決め、本人は ID トークン（候補のチャネルは wide）で確かめる。
import type { Context } from 'hono';
import { db, sql } from 'void/db';
import { env } from 'void/env';
import { googleCredentialsFromEnv } from '../calendar';
import { awardActivityMileage } from '../mileage';
import { attachTagAndFireSideEffects } from '../tags';
import { DEFAULT_MIN_LEAD_TIME_MINUTES, getAvailability, jstDate, slotMatches } from './availability';
import { friendInAccount, resolveLiffAccount, verifyLiffCaller } from './liff-auth';
import {
  findIdempotencyResponse,
  insertBookingIfFree,
  listMenuStaff,
  loadOfferedMenu,
  notifyForBooking,
  readJsonBody,
  runInBackground,
  saveIdempotencyResponse,
  str,
} from './salon-common';

const MAX_RANGE_DAYS = 28;

async function liffAccountId(c: Context): Promise<string | null> {
  return (await resolveLiffAccount(c.req.query('liffId')))?.id ?? null;
}

const unknownLiff = (c: Context) => c.json({ error: 'unknown_liff' }, 404);

export async function liffMenus(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return unknownLiff(c);
  const menus = await db.all(sql`
    SELECT id, name, category_label, description, duration_minutes, buffer_after_minutes, base_price, sort_order
      FROM menus
     WHERE line_account_id = ${accountId} AND is_active = 1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, id ASC`);
  return c.json({ menus });
}

export async function liffMenuStaff(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return unknownLiff(c);
  return c.json({ staff: await listMenuStaff(accountId, c.req.param('id')!) });
}

/**
 * 空き枠の query を読む。誤りなら応答を返す（LIFF と管理で共通）。
 * `from` と `to` は JST の YYYY-MM-DD、差は 28 日まで。
 */
export function readAvailabilityQuery(
  c: Context,
): { ok: true; menuId: string; staffId?: string; from: string; to: string } | { ok: false; response: Response } {
  const menuId = c.req.query('menu_id');
  const staffId = c.req.query('staff_id') || undefined;
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!menuId || !from || !to) return { ok: false, response: c.json({ error: 'missing_params' }, 400) };
  const days = (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400_000;
  // 日付として読めない値は NaN のまま通すと空の枠を返すので 400 にする
  if (!Number.isFinite(days)) return { ok: false, response: c.json({ error: 'missing_params' }, 400) };
  if (days > MAX_RANGE_DAYS) return { ok: false, response: c.json({ error: 'range_too_wide' }, 400) };
  return { ok: true, menuId, staffId, from, to };
}

export async function liffAvailability(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return unknownLiff(c);
  const q = readAvailabilityQuery(c);
  if (!q.ok) return q.response;
  const result = await getAvailability({
    lineAccountId: accountId,
    menuId: q.menuId,
    staffId: q.staffId,
    from: q.from,
    to: q.to,
    now: new Date(),
    minLeadTimeMinutes: DEFAULT_MIN_LEAD_TIME_MINUTES,
    credentials: googleCredentialsFromEnv(),
  });
  return c.json(result);
}

export async function liffCreateRequest(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return unknownLiff(c);
  const idemKey = c.req.header('Idempotency-Key');
  if (!idemKey) return c.json({ error: 'missing_idempotency_key' }, 400);
  const lineUserId = await verifyLiffCaller(c.req.header('Authorization'), 'wide');
  if (!lineUserId) return c.json({ error: 'unauthorized' }, 401);

  const body = (await readJsonBody(c)) ?? {};
  const menuId = str(body.menu_id);
  const staffId = str(body.staff_id);
  const startsAtRaw = str(body.starts_at);
  if (!menuId || !staffId || !startsAtRaw) return c.json({ error: 'missing_params' }, 400);

  const friend = await friendInAccount(lineUserId, accountId);
  if (!friend) return c.json({ error: 'friend_not_found' }, 404);

  const cached = await findIdempotencyResponse({ key: idemKey, lineAccountId: accountId, friendId: friend.id, now: new Date() });
  if (cached) return c.json(cached.body as Record<string, unknown>, cached.status as 201 | 409);

  if (friend.isFollowing === 0) return c.json({ error: 'cannot_book' }, 403);

  const menu = await loadOfferedMenu(accountId, menuId, staffId);
  if (!menu || menu.is_offered !== 1) return c.json({ error: 'menu_not_offered' }, 422);
  const startsAt = new Date(startsAtRaw);
  if (Number.isNaN(startsAt.getTime())) return c.json({ error: 'invalid_starts_at' }, 422);
  if (startsAt < new Date()) return c.json({ error: 'past_datetime' }, 422);
  const endsAt = new Date(startsAt.getTime() + menu.dur * 60_000);
  const blockEndsAt = new Date(endsAt.getTime() + menu.buffer_after_minutes * 60_000);

  // 確定の直前に、勤務時間・Google・リードタイム・既存の予約をもう一度突き合わせる
  const day = jstDate(startsAt);
  const latest = await getAvailability({
    lineAccountId: accountId,
    menuId,
    staffId,
    from: day,
    to: day,
    now: new Date(),
    minLeadTimeMinutes: DEFAULT_MIN_LEAD_TIME_MINUTES,
    credentials: googleCredentialsFromEnv(),
  });
  if (!slotMatches(latest, staffId, startsAt.toISOString())) return c.json({ error: 'slot_not_available' }, 422);

  const bookingId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const inserted = await insertBookingIfFree({
    id: bookingId,
    lineAccountId: accountId,
    friendId: friend.id,
    staffId,
    menuId,
    startsAt,
    endsAt,
    blockEndsAt,
    status: 'requested',
    customerNote: typeof body.customer_note === 'string' ? body.customer_note : null,
    price: menu.price,
    requestedAt: nowIso,
    decidedAt: null,
  });
  if (!inserted) {
    const conflict = { error: 'slot_conflict' };
    await saveIdempotencyResponse({ key: idemKey, lineAccountId: accountId, friendId: friend.id, status: 409, body: conflict, now: new Date() });
    return c.json(conflict, 409);
  }

  await runInBackground(
    c,
    awardActivityMileage({
      eventType: 'booking_created',
      source: 'booking',
      sourceEventId: bookingId,
      friendId: friend.id,
      metadata: { bookingType: 'salon', menuId, staffId },
      occurredAt: nowIso,
    }),
  );
  await runInBackground(c, notifyForBooking(bookingId, 'requested'));
  if (menu.auto_tag_id) {
    await runInBackground(
      c,
      attachTagAndFireSideEffects(friend.id, menu.auto_tag_id, {
        push: { workerUrl: env.WORKER_URL?.trim() || undefined },
        lineAccountId: accountId,
      }),
    );
  }

  const response = { booking_id: bookingId, status: 'requested' };
  await saveIdempotencyResponse({ key: idemKey, lineAccountId: accountId, friendId: friend.id, status: 201, body: response, now: new Date() });
  return c.json(response, 201);
}

export async function liffMyBookings(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return unknownLiff(c);
  // 履歴も本人確認を必須にする（query の userId には頼らない）
  const lineUserId = await verifyLiffCaller(c.req.header('Authorization'), 'wide');
  if (!lineUserId) return c.json({ error: 'unauthorized' }, 401);
  const friend = await friendInAccount(lineUserId, accountId);
  if (!friend) return c.json({ upcoming: [], past: [] });
  const now = new Date().toISOString();
  const upcoming = await db.all(sql`
    SELECT b.id, b.starts_at, b.status, b.customer_note, m.name AS menu_name,
           s.display_name AS staff_name, s.profile_image_url
      FROM bookings b
      INNER JOIN menus m ON m.id = b.menu_id
      INNER JOIN staff s ON s.id = b.staff_id
     WHERE b.friend_id = ${friend.id} AND b.line_account_id = ${accountId}
       AND b.status IN ('requested','confirmed') AND b.starts_at >= ${now}
     ORDER BY b.starts_at ASC`);
  const past = await db.all(sql`
    SELECT b.id, b.starts_at, b.status, m.name AS menu_name,
           s.display_name AS staff_name, s.profile_image_url
      FROM bookings b
      INNER JOIN menus m ON m.id = b.menu_id
      INNER JOIN staff s ON s.id = b.staff_id
     WHERE b.friend_id = ${friend.id} AND b.line_account_id = ${accountId}
       AND (b.status NOT IN ('requested','confirmed') OR b.starts_at < ${now})
     ORDER BY b.requested_at DESC
     LIMIT 50`);
  return c.json({ upcoming, past });
}
