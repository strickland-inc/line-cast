import { eventBookingReminders, eventBookings, events, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, lineApi, testDb } from '../helpers';
import { hoursFromNow, insertBooking, insertEvent, insertReminder, insertSlot, setupEventWorld } from './events-fixtures';

let world: Awaited<ReturnType<typeof setupEventWorld>>;
const q = () => `account_id=${world.account.id}`;

beforeEach(async () => {
  world = await setupEventWorld();
});

describe('admin の入口', () => {
  it('未認証は 401', async () => {
    const res = await call('GET', `/api/events/admin/events?${q()}`);
    expect(res.status).toBe(401);
  });

  it('account_id が無ければ 400 account_id_required', async () => {
    const res = await call('GET', '/api/events/admin/events', { bearer: world.staff.apiKey });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ error: 'account_id_required' });
  });

  it('扱えないアカウントは 403 account_forbidden', async () => {
    const res = await call('GET', '/api/events/admin/events?account_id=nope', { bearer: world.staff.apiKey });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: 'account_forbidden' });
  });
});

describe('イベントの CRUD', () => {
  it('作成して一覧と1件で読める', async () => {
    const created = await call('POST', `/api/events/admin/events?${q()}`, {
      bearer: world.staff.apiKey,
      json: { name: '説明会', venue_name: '本社', reminder_hours_before: 2, is_published: 1 },
    });
    expect(created.status).toBe(201);
    const row = created.json();
    expect(row).toMatchObject({ name: '説明会', line_account_id: world.account.id, target_type: 'single', reminder_day_before_enabled: 1 });

    await insertSlot({ eventId: row.id, capacity: 3 });
    const list = await call('GET', `/api/events/admin/events?${q()}`, { bearer: world.staff.apiKey });
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: row.id, total_capacity: 3, total_active: 0, pending_count: 0 });
    expect(list.json().items[0].next_slot_starts_at).toBeTruthy();

    const one = await call('GET', `/api/events/admin/events/${row.id}?${q()}`, { bearer: world.staff.apiKey });
    expect(one.status).toBe(200);
    // 他のアカウントからは見えない
    const fromOther = await call('GET', `/api/events/admin/events/${row.id}?account_id=${world.other.id}`, { bearer: world.staff.apiKey });
    expect(fromOther.status).toBe(404);
  });

  it('入力の誤りは 422 invalid_<項目>', async () => {
    const noName = await call('POST', `/api/events/admin/events?${q()}`, { bearer: world.staff.apiKey, json: {} });
    expect(noName.status).toBe(422);
    expect(noName.json()).toEqual({ error: 'invalid_name' });
    const multi = await call('POST', `/api/events/admin/events?${q()}`, {
      bearer: world.staff.apiKey,
      json: { name: 'x', target_type: 'multi-account-dedup', account_ids: [world.account.id], dedup_priority: ['zzz'] },
    });
    expect(multi.json()).toEqual({ error: 'dedup_priority_not_subset' });
    const badVenue = await call('POST', `/api/events/admin/events?${q()}`, { bearer: world.staff.apiKey, json: { name: 'x', venue_name: { a: 1 } } });
    expect(badVenue.json()).toEqual({ error: 'invalid_venue_name' });
  });

  it('multi のイベントは account_ids のアカウントから扱える', async () => {
    const created = await call('POST', `/api/events/admin/events?${q()}`, {
      bearer: world.staff.apiKey,
      json: { name: '合同', target_type: 'multi-account-dedup', account_ids: [world.other.id, world.account.id] },
    });
    expect(created.json().line_account_id).toBe(world.other.id);
    const fromAccount = await call('GET', `/api/events/admin/events/${created.json().id}?${q()}`, { bearer: world.staff.apiKey });
    expect(fromAccount.status).toBe(200);
  });

  it('PUT はリマインダの設定を変えると confirmed の予約のリマインダを作り直す', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, reminderDayBeforeEnabled: 0 });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id });
    const res = await call('PUT', `/api/events/admin/events/${event.id}?${q()}`, {
      bearer: world.staff.apiKey,
      json: { reminder_hours_before: 3, name: '新しい名前' },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ name: '新しい名前', reminder_hours_before: 3 });
    expect(res.json().updated_at).toMatch(/Z$/);
    const reminders = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.bookingId, booking.id));
    expect(reminders.map((r) => [r.kind, r.status])).toEqual([['hours_before', 'pending']]);

    const bad = await call('PUT', `/api/events/admin/events/${event.id}?${q()}`, { bearer: world.staff.apiKey, json: { is_published: 2 } });
    expect(bad.status).toBe(422);
  });

  it('DELETE は有効な予約があれば 409、無ければ 204 で論理削除', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id });
    const blocked = await call('DELETE', `/api/events/admin/events/${event.id}?${q()}`, { bearer: world.staff.apiKey });
    expect(blocked.status).toBe(409);
    expect(blocked.json()).toEqual({ error: 'event_has_active_bookings' });

    await testDb().update(eventBookings).set({ status: 'cancelled' }).where(eq(eventBookings.id, booking.id));
    const res = await call('DELETE', `/api/events/admin/events/${event.id}?${q()}`, {
      ...cookieSession(world.staff.apiKey),
    });
    expect(res.status).toBe(204);
    const [row] = await testDb().select().from(events).where(eq(events.id, event.id));
    expect(row!.deletedAt).toBeTruthy();
    const again = await call('DELETE', `/api/events/admin/events/${event.id}?${q()}`, { bearer: world.staff.apiKey });
    expect(again.status).toBe(404);
  });
});

describe('枠', () => {
  it('一括追加は1件でも誤りがあれば何も入れない', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const bad = await call('POST', `/api/events/admin/events/${event.id}/slots?${q()}`, {
      bearer: world.staff.apiKey,
      json: { slots: [{ starts_at: hoursFromNow(1), ends_at: hoursFromNow(2) }, { starts_at: hoursFromNow(3), ends_at: hoursFromNow(2) }] },
    });
    expect(bad.status).toBe(422);
    expect(bad.json()).toEqual({ error: 'invalid_slot_range' });
    const empty = await call('GET', `/api/events/admin/events/${event.id}/slots?${q()}`, { bearer: world.staff.apiKey });
    expect(empty.json().items).toEqual([]);

    const ok = await call('POST', `/api/events/admin/events/${event.id}/slots?${q()}`, {
      bearer: world.staff.apiKey,
      json: { slots: [{ starts_at: hoursFromNow(1), ends_at: hoursFromNow(2), capacity: 5 }] },
    });
    expect(ok.status).toBe(201);
    expect(ok.json().items[0]).toMatchObject({ capacity: 5, is_active: 1 });
    const none = await call('POST', `/api/events/admin/events/${event.id}/slots?${q()}`, { bearer: world.staff.apiKey, json: { slots: [] } });
    expect(none.json()).toEqual({ error: 'slots_required' });
  });

  it('PUT で開始時刻を動かすとリマインダを作り直し、予約のある枠は消せない', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, reminderDayBeforeEnabled: 0, reminderHoursBefore: 1 });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id });
    const old = await insertReminder({ bookingId: booking.id, scheduledAt: hoursFromNow(71) });
    const res = await call('PUT', `/api/events/admin/events/${event.id}/slots/${slot.id}?${q()}`, {
      bearer: world.staff.apiKey,
      json: { starts_at: hoursFromNow(48), ends_at: hoursFromNow(50) },
    });
    expect(res.status).toBe(200);
    const reminders = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.bookingId, booking.id));
    expect(reminders.find((r) => r.id === old.id)!.status).toBe('cancelled');
    expect(reminders.filter((r) => r.status === 'pending')).toHaveLength(1);

    const del = await call('DELETE', `/api/events/admin/events/${event.id}/slots/${slot.id}?${q()}`, { bearer: world.staff.apiKey });
    expect(del.status).toBe(409);
    expect(del.json()).toEqual({ error: 'slot_has_bookings' });
    const badCap = await call('PUT', `/api/events/admin/events/${event.id}/slots/${slot.id}?${q()}`, { bearer: world.staff.apiKey, json: { capacity: 0 } });
    expect(badCap.json()).toEqual({ error: 'invalid_capacity' });
  });

  it('予約の無い枠は 204 で消せる', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id });
    const slot = await insertSlot({ eventId: event.id });
    const res = await call('DELETE', `/api/events/admin/events/${event.id}/slots/${slot.id}?${q()}`, { bearer: world.staff.apiKey });
    expect(res.status).toBe(204);
  });
});

describe('予約の対応', () => {
  async function requested() {
    const event = await insertEvent({ lineAccountId: world.account.id, requiresApproval: 1, reminderHoursBefore: 2 });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({
      lineAccountId: world.account.id,
      eventId: event.id,
      slotId: slot.id,
      friendId: world.friend.id,
      status: 'requested',
    });
    return { event, slot, booking };
  }

  it('件数と一覧', async () => {
    const { event, booking } = await requested();
    const count = await call('GET', `/api/events/admin/events/notifications/pending?${q()}`, { bearer: world.staff.apiKey });
    expect(count.json()).toEqual({ count: 1 });
    const list = await call('GET', `/api/events/admin/events/${event.id}/bookings?${q()}&status=requested`, { bearer: world.staff.apiKey });
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: booking.id, friend_line_user_id: world.friend.lineUserId });
  });

  it('承認するとリマインダを作り、確定を通知して messages_log に残す。2回目は 409', async () => {
    const { event, booking } = await requested();
    const res = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/decide?${q()}`, {
      bearer: world.staff.apiKey,
      json: { action: 'confirm' },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ status: 'confirmed', decided_by_staff_id: world.staff.id });
    expect(res.json().decided_at).toMatch(/Z$/);
    const push = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push).toHaveLength(1);
    expect(push[0]!.headers.authorization).toBe(`Bearer ${world.account.channelAccessToken}`);
    expect(push[0]!.json().messages[0].text).toContain('イベント予約が確定しました。');
    const logs = await testDb().select().from(messagesLog).where(eq(messagesLog.friendId, world.friend.id));
    expect(logs).toMatchObject([{ source: 'event_booking', lineAccountId: world.account.id, direction: 'outgoing' }]);
    const reminders = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.bookingId, booking.id));
    expect(reminders.length).toBeGreaterThan(0);

    const again = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/decide?${q()}`, {
      bearer: world.staff.apiKey,
      json: { action: 'reject' },
    });
    expect(again.status).toBe(409);
    expect(again.json()).toEqual({ error: 'already_decided' });
  });

  it('却下は理由をメモに足し、action の誤りは 422', async () => {
    const { event, booking } = await requested();
    const bad = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/decide?${q()}`, {
      bearer: world.staff.apiKey,
      json: { action: 'maybe' },
    });
    expect(bad.status).toBe(422);
    expect(bad.json()).toEqual({ error: 'invalid_action' });
    const res = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/decide?${q()}`, {
      bearer: world.staff.apiKey,
      json: { action: 'reject', reason: '満席' },
    });
    expect(res.json()).toMatchObject({ status: 'rejected', internal_note: '[reject reason] 満席' });
  });

  it('admin の取り消しはリマインダを止めて通知する', async () => {
    const { event, booking } = await requested();
    const reminder = await insertReminder({ bookingId: booking.id });
    const res = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/cancel?${q()}`, { bearer: world.staff.apiKey });
    expect(res.json()).toEqual({ ok: true });
    const [row] = await testDb().select().from(eventBookings).where(eq(eventBookings.id, booking.id));
    expect(row).toMatchObject({ status: 'cancelled', cancelledBy: 'admin' });
    const [r] = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.id, reminder.id));
    expect(r!.status).toBe('cancelled');
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toContain('運営側でイベント予約をキャンセル');
    const again = await call('POST', `/api/events/admin/events/${event.id}/bookings/${booking.id}/cancel?${q()}`, { bearer: world.staff.apiKey });
    expect(again.status).toBe(409);
  });

  it('PUT は confirmed を attended にでき、requested からは 409、不正な status は 422', async () => {
    const { event, booking } = await requested();
    const fromRequested = await call('PUT', `/api/events/admin/events/${event.id}/bookings/${booking.id}?${q()}`, {
      bearer: world.staff.apiKey,
      json: { status: 'attended' },
    });
    expect(fromRequested.status).toBe(409);
    await testDb().update(eventBookings).set({ status: 'confirmed' }).where(eq(eventBookings.id, booking.id));
    const ok = await call('PUT', `/api/events/admin/events/${event.id}/bookings/${booking.id}?${q()}`, {
      bearer: world.staff.apiKey,
      json: { status: 'attended', internal_note: '来場' },
    });
    expect(ok.json()).toMatchObject({ status: 'attended', internal_note: '来場' });
    const bad = await call('PUT', `/api/events/admin/events/${event.id}/bookings/${booking.id}?${q()}`, {
      bearer: world.staff.apiKey,
      json: { status: 'gone' },
    });
    expect(bad.json()).toEqual({ error: 'invalid_status' });
  });
});
