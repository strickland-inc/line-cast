// イベント予約の LIFF API（/api/liff/events/*）。
// どのルートも query の liffId でアカウントを決める（無いか合わなければ 400 liff_account_resolution_failed）。
// 本人確認は `Authorization: Bearer <ID トークン>` を verifyLiffCaller の narrow（env と login_channel_id）で照会する。
import type { Context } from 'hono';
import { db, sql } from 'void/db';
import { friendInAccount, resolveLiffAccount, verifyLiffCaller } from '../../booking/liff-auth';
import { awardActivityMileage } from '../../mileage';
import { errorJson } from './admin';
import { finalizeEventIdempotency, reserveEventIdempotency } from './idempotency';
import { notifyBookingFriend } from './notify';
import { cancelPendingRemindersFor, scheduleRemindersForConfirmed } from './reminders';
import { computeIdentityKey, CUSTOMER_NOTE_MAX, EVENT_IDEMPOTENCY_TTL_MINUTES, ownedByAccountSql, readJsonObject, utcNow, type Row } from './shared';

type Status = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 410 | 422 | 429 | 500;

async function liffAccountId(c: Context): Promise<string | null> {
  return (await resolveLiffAccount(c.req.query('liffId')))?.id ?? null;
}

async function caller(c: Context): Promise<string | null> {
  return verifyLiffCaller(c.req.header('Authorization'), 'narrow');
}

/** アカウントと本人を確かめ、そのアカウントの友だちを返す。友だちが無いときは friend: null */
async function liffContext(c: Context): Promise<{ response: Response } | { accountId: string; friendId: string | null }> {
  const accountId = await liffAccountId(c);
  if (!accountId) return { response: errorJson(c, 'liff_account_resolution_failed', 400) };
  const lineUserId = await caller(c);
  if (!lineUserId) return { response: errorJson(c, 'unauthorized', 401) };
  const friend = await friendInAccount(lineUserId, accountId);
  return { accountId, friendId: friend?.id ?? null };
}

const MY_BOOKING_COLUMNS = sql.raw(`b.id, b.event_id, b.status, b.customer_note, b.requested_at, b.decided_at, b.cancelled_at,
  e.name AS event_name, e.image_url AS event_image_url, e.venue_name, e.venue_url, e.cancel_deadline_hours_before,
  s.starts_at AS slot_starts_at, s.ends_at AS slot_ends_at`);

/** GET /api/liff/events/me。tab=past か、それ以外は upcoming */
export async function listMyBookings(c: Context): Promise<Response> {
  const ctx = await liffContext(c);
  if ('response' in ctx) return ctx.response;
  if (!ctx.friendId) return c.json({ items: [] });
  const now = utcNow();
  const items =
    c.req.query('tab') === 'past'
      ? await db.all<Row>(sql`
          SELECT ${MY_BOOKING_COLUMNS}
            FROM event_bookings b JOIN events e ON e.id = b.event_id JOIN event_slots s ON s.id = b.slot_id
           WHERE b.friend_id = ${ctx.friendId} AND b.line_account_id = ${ctx.accountId}
             AND (b.status NOT IN ('requested','confirmed') OR s.starts_at < ${now})
           ORDER BY s.starts_at DESC`)
      : await db.all<Row>(sql`
          SELECT ${MY_BOOKING_COLUMNS}
            FROM event_bookings b JOIN events e ON e.id = b.event_id JOIN event_slots s ON s.id = b.slot_id
           WHERE b.friend_id = ${ctx.friendId} AND b.line_account_id = ${ctx.accountId}
             AND b.status IN ('requested','confirmed') AND s.starts_at >= ${now}
           ORDER BY s.starts_at ASC`);
  return c.json({ items });
}

/** GET /api/liff/events/me/:bookingId。confirmed のときだけ confirmation_message_extra を返す */
export async function getMyBooking(c: Context): Promise<Response> {
  const ctx = await liffContext(c);
  if ('response' in ctx) return ctx.response;
  if (!ctx.friendId) return errorJson(c, 'not_found', 404);
  const row = await db.get<Row>(sql`
    SELECT ${MY_BOOKING_COLUMNS},
           e.description AS event_description,
           CASE WHEN b.status = 'confirmed' THEN e.confirmation_message_extra ELSE NULL END AS confirmation_message_extra
      FROM event_bookings b JOIN events e ON e.id = b.event_id JOIN event_slots s ON s.id = b.slot_id
     WHERE b.id = ${c.req.param('bookingId')!} AND b.friend_id = ${ctx.friendId} AND b.line_account_id = ${ctx.accountId}`);
  if (!row) return errorJson(c, 'not_found', 404);
  return c.json(row);
}

/**
 * POST /api/liff/events/me/:bookingId/cancel。締切（開始の N 時間前）までなら友だちが自分で取り消せる。
 * 読んだ状態のときだけ変え、管理画面の操作と重なって負けたら 409（上書きしない）。
 */
export async function cancelMyBooking(c: Context): Promise<Response> {
  const ctx = await liffContext(c);
  if ('response' in ctx) return ctx.response;
  if (!ctx.friendId) return errorJson(c, 'friend_not_found', 404);
  const row = await db.get<{ id: string; status: string; cancel_deadline_hours_before: number | null; slot_starts_at: string }>(sql`
    SELECT b.id, b.status, e.cancel_deadline_hours_before, s.starts_at AS slot_starts_at
      FROM event_bookings b JOIN events e ON e.id = b.event_id JOIN event_slots s ON s.id = b.slot_id
     WHERE b.id = ${c.req.param('bookingId')!} AND b.friend_id = ${ctx.friendId} AND b.line_account_id = ${ctx.accountId}`);
  if (!row) return errorJson(c, 'not_found', 404);
  if (row.status !== 'requested' && row.status !== 'confirmed') return errorJson(c, 'invalid_state', 409);
  if (row.cancel_deadline_hours_before == null) return errorJson(c, 'cancel_not_allowed', 403);
  const deadline = new Date(row.slot_starts_at).getTime() - row.cancel_deadline_hours_before * 3600_000;
  if (deadline <= Date.now()) return errorJson(c, 'cancel_deadline_passed', 409);
  const now = utcNow();
  const updated = await db.run(sql`
    UPDATE event_bookings SET status = 'cancelled', cancelled_at = ${now}, cancelled_by = 'friend', updated_at = ${now}
     WHERE id = ${row.id} AND status = ${row.status}`);
  if ((updated.meta?.changes ?? 0) === 0) return errorJson(c, 'invalid_state', 409);
  await cancelPendingRemindersFor(row.id);
  return c.json({ ok: true });
}

async function publishedEvent(eventId: string, accountId: string): Promise<Row | null> {
  return (
    (await db.get<Row>(sql`
      SELECT * FROM events WHERE id = ${eventId} AND deleted_at IS NULL AND is_published = 1 AND ${ownedByAccountSql(accountId)}`)) ?? null
  );
}

/**
 * GET /api/liff/events/:id。トークンがあれば、同じ人（identity_key）の有効な予約を my_existing_booking に添える。
 * 行全体（SELECT *）を返す（line-harness-oss と同じ。LIFF が列を選んで読む）。
 */
export async function getPublicEvent(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return errorJson(c, 'liff_account_resolution_failed', 400);
  const eventId = c.req.param('id')!;
  const event = await publishedEvent(eventId, accountId);
  if (!event) return errorJson(c, 'not_found', 404);
  let existing: Row | null = null;
  let lineUserId: string | null = null;
  try {
    lineUserId = await caller(c);
  } catch {
    lineUserId = null;
  }
  if (lineUserId) {
    const friend = await db.get<{ id: string; user_id: string | null; picture_url: string | null }>(sql`
      SELECT id, user_id, picture_url FROM friends WHERE line_user_id = ${lineUserId} AND line_account_id = ${accountId}`);
    if (friend) {
      existing =
        (await db.get<Row>(sql`
          SELECT b.id, b.status, b.line_account_id, s.starts_at AS slot_starts_at
            FROM event_bookings b JOIN event_slots s ON s.id = b.slot_id
           WHERE b.event_id = ${eventId} AND b.identity_key = ${computeIdentityKey(friend)} AND b.status IN ('requested','confirmed')
           LIMIT 1`)) ?? null;
    }
  }
  return c.json({ ...event, my_existing_booking: existing });
}

/** GET /api/liff/events/:id/slots。有効で、まだ始まっていない枠と残りの数 */
export async function listPublicSlots(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return errorJson(c, 'liff_account_resolution_failed', 400);
  const eventId = c.req.param('id')!;
  if (!(await publishedEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
  const slots = await db.all<{
    id: string;
    event_id: string;
    starts_at: string;
    ends_at: string;
    capacity: number | null;
    is_active: number;
    sort_order: number;
    active_count: number;
  }>(sql`
    SELECT s.id, s.event_id, s.starts_at, s.ends_at, s.capacity, s.is_active, s.sort_order,
           (SELECT COUNT(*) FROM event_bookings b WHERE b.slot_id = s.id AND b.status IN ('requested','confirmed')) AS active_count
      FROM event_slots s
     WHERE s.event_id = ${eventId} AND s.deleted_at IS NULL AND s.is_active = 1
       AND s.starts_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
     ORDER BY s.sort_order ASC, s.starts_at ASC`);
  const items = slots.map((s) => ({ ...s, remaining: s.capacity == null ? null : Math.max(0, s.capacity - s.active_count) }));
  return c.json({ items });
}

interface BookingEvent {
  id: string;
  requires_approval: number;
  max_bookings_per_friend: number | null;
}

/**
 * POST /api/liff/events/:id/bookings。
 * 1. Idempotency-Key を予約行で確保する（同じ key の同時の要求は 429、終わった要求は保存済みの応答）
 * 2. 公開・枠・開始前を確かめ、定員の事前検査
 * 3. INSERT してから数え直し、定員を超えていたら `requested_at, id` の順で負けた側（自分）を消す。1人あたりの上限も同じ
 *    （上限が null でも、数え直しは 1 件として扱う）
 * 4. マイル booking_created、confirmed ならリマインダ、受付の通知（失敗しても予約は残す）
 */
export async function createBooking(c: Context): Promise<Response> {
  const accountId = await liffAccountId(c);
  if (!accountId) return errorJson(c, 'liff_account_resolution_failed', 400);
  const key = c.req.header('Idempotency-Key');
  if (!key) return errorJson(c, 'idempotency_key_required', 400);
  const lineUserId = await caller(c);
  if (!lineUserId) return errorJson(c, 'unauthorized', 401);
  const friend = await db.get<{ id: string; user_id: string | null; picture_url: string | null }>(sql`
    SELECT id, user_id, picture_url FROM friends
     WHERE line_user_id = ${lineUserId} AND line_account_id = ${accountId} AND is_following = 1`);
  if (!friend) return errorJson(c, 'friend_not_found', 404);

  const scope = { key, lineAccountId: accountId, friendId: friend.id };
  const reservation = await reserveEventIdempotency({ ...scope, ttlMinutes: EVENT_IDEMPOTENCY_TTL_MINUTES, now: new Date() });
  if (reservation.kind === 'cached') return c.json(reservation.body as Row, reservation.status as Status);
  if (reservation.kind === 'in_progress') return errorJson(c, 'idempotent_in_progress', 429);

  const finish = async (status: Status, body: Row): Promise<Response> => {
    await finalizeEventIdempotency({ ...scope, status, body });
    return c.json(body, status);
  };
  try {
    return await bookingFlow(c, { accountId, friend, finish });
  } catch (error) {
    console.error('[event-booking] booking flow threw', error);
    return finish(500, { error: 'internal_error' });
  }
}

async function bookingFlow(
  c: Context,
  input: {
    accountId: string;
    friend: { id: string; user_id: string | null; picture_url: string | null };
    finish: (status: Status, body: Row) => Promise<Response>;
  },
): Promise<Response> {
  const { accountId, friend, finish } = input;
  const event = await db.get<BookingEvent>(sql`
    SELECT id, requires_approval, max_bookings_per_friend FROM events
     WHERE id = ${c.req.param('id')!} AND deleted_at IS NULL AND is_published = 1 AND ${ownedByAccountSql(accountId)}`);
  if (!event) return finish(409, { error: 'event_unpublished' });

  const body = await readJsonObject(c.req);
  if (typeof body.slot_id !== 'string' || body.slot_id.length === 0) return finish(422, { error: 'invalid_slot_id' });
  if (body.customer_note != null && (typeof body.customer_note !== 'string' || body.customer_note.length > CUSTOMER_NOTE_MAX)) {
    return finish(422, { error: 'invalid_customer_note' });
  }
  const slot = await db.get<{ id: string; starts_at: string; is_active: number; capacity: number | null }>(sql`
    SELECT id, starts_at, is_active, capacity FROM event_slots WHERE id = ${body.slot_id} AND event_id = ${event.id} AND deleted_at IS NULL`);
  if (!slot || slot.is_active !== 1) return finish(409, { error: 'slot_inactive' });
  if (new Date(slot.starts_at).getTime() <= Date.now()) return finish(410, { error: 'slot_started' });

  const activeInSlot = async () =>
    (await db.get<{ c: number }>(sql`SELECT COUNT(*) AS c FROM event_bookings WHERE slot_id = ${slot.id} AND status IN ('requested','confirmed')`))?.c ?? 0;
  if (slot.capacity != null && (await activeInSlot()) >= slot.capacity) return finish(409, { error: 'slot_full' });

  const identityKey = computeIdentityKey(friend);
  if (event.max_bookings_per_friend != null) {
    const same = await db.get<{ id: string; status: string; slot_starts_at: string; total: number }>(sql`
      SELECT b.id, b.status, s.starts_at AS slot_starts_at, COUNT(*) OVER () AS total
        FROM event_bookings b JOIN event_slots s ON s.id = b.slot_id
       WHERE b.event_id = ${event.id} AND b.identity_key = ${identityKey} AND b.status IN ('requested','confirmed')
       ORDER BY b.requested_at ASC LIMIT 1`);
    if (same && same.total >= event.max_bookings_per_friend) {
      if (event.max_bookings_per_friend === 1) {
        return finish(409, {
          error: 'duplicate_friend_booking',
          existing: { id: same.id, status: same.status, slot_starts_at: same.slot_starts_at },
        });
      }
      return finish(409, { error: 'over_friend_limit' });
    }
  }

  const status = event.requires_approval === 1 ? 'requested' : 'confirmed';
  const id = crypto.randomUUID();
  const now = utcNow();
  await db.run(sql`
    INSERT INTO event_bookings (id, line_account_id, event_id, slot_id, friend_id, status, customer_note, requested_at, identity_key)
    VALUES (${id}, ${accountId}, ${event.id}, ${slot.id}, ${friend.id}, ${status}, ${(body.customer_note as string | null | undefined) ?? null}, ${now}, ${identityKey})`);

  // 数え直し。定員の中に入れなかったら自分の行を消す
  if (slot.capacity != null && (await activeInSlot()) > slot.capacity) {
    const winners = await db.all<{ id: string }>(sql`
      SELECT id FROM event_bookings WHERE slot_id = ${slot.id} AND status IN ('requested','confirmed')
       ORDER BY requested_at ASC, id ASC LIMIT ${slot.capacity}`);
    if (!winners.some((w) => w.id === id)) {
      await db.run(sql`DELETE FROM event_bookings WHERE id = ${id}`);
      return finish(409, { error: 'slot_full' });
    }
  }
  const effectiveMax = event.max_bookings_per_friend ?? 1;
  const sameCount =
    (await db.get<{ c: number }>(sql`
      SELECT COUNT(*) AS c FROM event_bookings WHERE event_id = ${event.id} AND identity_key = ${identityKey} AND status IN ('requested','confirmed')`))?.c ?? 0;
  if (sameCount > effectiveMax) {
    const winners = await db.all<{ id: string }>(sql`
      SELECT id FROM event_bookings WHERE event_id = ${event.id} AND identity_key = ${identityKey} AND status IN ('requested','confirmed')
       ORDER BY requested_at ASC, id ASC LIMIT ${effectiveMax}`);
    if (!winners.some((w) => w.id === id)) {
      await db.run(sql`DELETE FROM event_bookings WHERE id = ${id}`);
      return finish(409, { error: effectiveMax === 1 ? 'duplicate_friend_booking' : 'over_friend_limit' });
    }
  }

  await awardActivityMileage({
    eventType: 'booking_created',
    source: 'event_booking',
    sourceEventId: id,
    friendId: friend.id,
    metadata: { bookingType: 'event', eventId: event.id, slotId: slot.id },
    occurredAt: now,
  });
  if (status === 'confirmed') await scheduleRemindersForConfirmed(id);
  await notifyBookingFriend(id, status === 'requested' ? 'received_pending' : 'received_confirmed');
  return finish(201, { id, status });
}
