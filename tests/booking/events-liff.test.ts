import { engagementEvents, eventBookingIdempotencyKeys, eventBookingReminders, eventBookings, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, createFriend, lineApi, testDb } from '../helpers';
import { hoursFromNow, insertBooking, insertEvent, insertSlot, LIFF_ID, setupEventWorld, FIXTURE_ID_TOKEN } from './events-fixtures';
import { mockLiffTokens } from './helpers';

let world: Awaited<ReturnType<typeof setupEventWorld>>;
const auth = { Authorization: `Bearer ${FIXTURE_ID_TOKEN}` };

beforeEach(async () => {
  world = await setupEventWorld();
});

function book(eventId: string, slotId: string, key = crypto.randomUUID(), headers: Record<string, string> = auth) {
  return call('POST', `/api/liff/events/${eventId}/bookings?liffId=${LIFF_ID}`, {
    headers: { ...headers, 'Idempotency-Key': key },
    json: { slot_id: slotId, customer_note: 'よろしく' },
  });
}

describe('GET /api/liff/events/:id と slots', () => {
  it('公開のイベントを返し、トークンがあれば既存の予約を添える', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, maxBookingsPerFriend: 1 });
    const slot = await insertSlot({ eventId: event.id, capacity: 2 });
    const anon = await call('GET', `/api/liff/events/${event.id}?liffId=${LIFF_ID}`);
    expect(anon.status).toBe(200);
    expect(anon.json()).toMatchObject({ id: event.id, name: 'Seminar', my_existing_booking: null });

    await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id, identityKey: `solo:${world.friend.id}` });
    const mine = await call('GET', `/api/liff/events/${event.id}?liffId=${LIFF_ID}`, { headers: auth });
    expect(mine.json().my_existing_booking).toMatchObject({ status: 'confirmed', line_account_id: world.account.id });

    const slots = await call('GET', `/api/liff/events/${event.id}/slots?liffId=${LIFF_ID}`);
    expect(slots.json().items).toEqual([expect.objectContaining({ id: slot.id, active_count: 1, remaining: 1 })]);
  });

  it('liffId が無いか合わなければ 400、非公開は 404', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, isPublished: 0 });
    const noLiff = await call('GET', `/api/liff/events/${event.id}`);
    expect(noLiff.status).toBe(400);
    expect(noLiff.json()).toEqual({ error: 'liff_account_resolution_failed' });
    const hidden = await call('GET', `/api/liff/events/${event.id}?liffId=${LIFF_ID}`);
    expect(hidden.status).toBe(404);
    expect((await call('GET', `/api/liff/events/${event.id}/slots?liffId=nope`)).status).toBe(400);
  });
});

describe('POST /api/liff/events/:id/bookings', () => {
  it('承認なしなら confirmed で作り、リマインダ・マイル・受付の通知（記録つき）', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, reminderHoursBefore: 2 });
    const slot = await insertSlot({ eventId: event.id, capacity: 5 });
    const res = await book(event.id, slot.id);
    expect(res.status).toBe(201);
    const { id, status } = res.json();
    expect(status).toBe('confirmed');
    const [row] = await testDb().select().from(eventBookings).where(eq(eventBookings.id, id));
    expect(row).toMatchObject({ customerNote: 'よろしく', identityKey: `solo:${world.friend.id}`, lineAccountId: world.account.id });
    expect(row!.requestedAt).toMatch(/Z$/);
    const reminders = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.bookingId, id));
    expect(reminders.map((r) => r.kind).sort()).toEqual(['day_before', 'hours_before']);
    const mileage = await testDb().select().from(engagementEvents).where(eq(engagementEvents.eventType, 'booking_created'));
    expect(mileage).toHaveLength(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toContain('イベント予約が確定しました。');
    expect(await testDb().select().from(messagesLog).where(eq(messagesLog.friendId, world.friend.id))).toHaveLength(1);
  });

  it('承認制なら requested で、リマインダは作らない', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, requiresApproval: 1 });
    const slot = await insertSlot({ eventId: event.id });
    const res = await book(event.id, slot.id);
    expect(res.json().status).toBe('requested');
    expect(await testDb().select().from(eventBookingReminders)).toHaveLength(0);
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toContain('運営の承認をお待ちください');
  });

  it('同じ Idempotency-Key は保存済みの応答を返し、処理中なら 429', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const slot = await insertSlot({ eventId: event.id });
    const first = await book(event.id, slot.id, 'key-1');
    const replay = await book(event.id, slot.id, 'key-1');
    expect(replay.status).toBe(201);
    expect(replay.json()).toEqual(first.json());
    expect(await testDb().select().from(eventBookings)).toHaveLength(1);

    await testDb().insert(eventBookingIdempotencyKeys).values({
      key: 'key-busy',
      lineAccountId: world.account.id,
      friendId: world.friend.id,
      responseStatus: 0,
      responseBody: '',
      expiresAt: hoursFromNow(1),
    });
    const busy = await book(event.id, slot.id, 'key-busy');
    expect(busy.status).toBe(429);
    expect(busy.json()).toEqual({ error: 'idempotent_in_progress' });
  });

  it('最後の1席を2人が同時に取りに来ても1人だけが通る', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const slot = await insertSlot({ eventId: event.id, capacity: 1 });
    const second = await createFriend({ lineAccountId: world.account.id });
    mockLiffTokens({ [FIXTURE_ID_TOKEN]: world.friend.lineUserId, 'token-2': second.lineUserId });
    const [a, b] = await Promise.all([book(event.id, slot.id), book(event.id, slot.id, undefined, { Authorization: 'Bearer token-2' })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.json()).toEqual({ error: 'slot_full' });
    expect(await testDb().select().from(eventBookings)).toHaveLength(1);
  });

  it('同じ人の2件目は duplicate_friend_booking（上限 null でも1人1件）', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const slotA = await insertSlot({ eventId: event.id });
    const slotB = await insertSlot({ eventId: event.id });
    expect((await book(event.id, slotA.id)).status).toBe(201);
    const dup = await book(event.id, slotB.id);
    expect(dup.status).toBe(409);
    expect(dup.json()).toEqual({ error: 'duplicate_friend_booking' });
  });

  it('入力と状態の誤り', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const started = await insertSlot({ eventId: event.id, startsAt: hoursFromNow(-1), endsAt: hoursFromNow(1) });
    const noKey = await call('POST', `/api/liff/events/${event.id}/bookings?liffId=${LIFF_ID}`, { headers: auth, json: { slot_id: started.id } });
    expect(noKey.json()).toEqual({ error: 'idempotency_key_required' });
    const noAuth = await book(event.id, started.id, undefined, {});
    expect(noAuth.status).toBe(401);
    expect((await book(event.id, started.id)).status).toBe(410);
    const badSlot = await call('POST', `/api/liff/events/${event.id}/bookings?liffId=${LIFF_ID}`, {
      headers: { ...auth, 'Idempotency-Key': 'k-bad' },
      json: {},
    });
    expect(badSlot.status).toBe(422);
    expect(badSlot.json()).toEqual({ error: 'invalid_slot_id' });
  });
});

describe('自分の予約', () => {
  it('一覧・1件・取り消し', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, cancelDeadlineHoursBefore: 24, confirmationMessageExtra: '持ち物: 筆記具' });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id });

    const list = await call('GET', `/api/liff/events/me?liffId=${LIFF_ID}`, { headers: auth });
    expect(list.json().items).toEqual([expect.objectContaining({ id: booking.id, event_name: 'Seminar' })]);
    const past = await call('GET', `/api/liff/events/me?liffId=${LIFF_ID}&tab=past`, { headers: auth });
    expect(past.json().items).toEqual([]);
    const one = await call('GET', `/api/liff/events/me/${booking.id}?liffId=${LIFF_ID}`, { headers: auth });
    expect(one.json()).toMatchObject({ id: booking.id, confirmation_message_extra: '持ち物: 筆記具' });

    const cancel = await call('POST', `/api/liff/events/me/${booking.id}/cancel?liffId=${LIFF_ID}`, { headers: auth });
    expect(cancel.json()).toEqual({ ok: true });
    const [row] = await testDb().select().from(eventBookings).where(eq(eventBookings.id, booking.id));
    expect(row).toMatchObject({ status: 'cancelled', cancelledBy: 'friend' });
    const again = await call('POST', `/api/liff/events/me/${booking.id}/cancel?liffId=${LIFF_ID}`, { headers: auth });
    expect(again.status).toBe(409);
    expect(again.json()).toEqual({ error: 'invalid_state' });
  });

  it('締切が無ければ 403、過ぎていれば 409、未認証は 401', async () => {
    const noDeadline = await insertEvent({ lineAccountId: world.account.id });
    const slot = await insertSlot({ eventId: noDeadline.id });
    const b1 = await insertBooking({ lineAccountId: world.account.id, eventId: noDeadline.id, slotId: slot.id, friendId: world.friend.id });
    expect((await call('POST', `/api/liff/events/me/${b1.id}/cancel?liffId=${LIFF_ID}`, { headers: auth })).json()).toEqual({ error: 'cancel_not_allowed' });

    const tight = await insertEvent({ lineAccountId: world.account.id, cancelDeadlineHoursBefore: 100 });
    const slot2 = await insertSlot({ eventId: tight.id });
    const b2 = await insertBooking({ lineAccountId: world.account.id, eventId: tight.id, slotId: slot2.id, friendId: world.friend.id });
    expect((await call('POST', `/api/liff/events/me/${b2.id}/cancel?liffId=${LIFF_ID}`, { headers: auth })).json()).toEqual({ error: 'cancel_deadline_passed' });

    expect((await call('GET', `/api/liff/events/me?liffId=${LIFF_ID}`)).status).toBe(401);
    expect((await call('GET', `/api/liff/events/me?liffId=${LIFF_ID}`, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
  });
});
