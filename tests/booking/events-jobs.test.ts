import { eventBookingIdempotencyKeys, eventBookingReminders, eventBookings, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { computeRemindersForBooking, processDueEventReminders, runEventBookingExpirer } from '../../src/server/events/booking';
import type { JobLogger } from '../../src/server/jobs';
import { lineApi, testDb } from '../helpers';
import { hoursFromNow, insertBooking, insertEvent, insertReminder, insertSlot, setupEventWorld } from './events-fixtures';

const logger: JobLogger = { info: () => {}, warn: () => {}, error: () => {} };
let world: Awaited<ReturnType<typeof setupEventWorld>>;

beforeEach(async () => {
  world = await setupEventWorld();
});

async function confirmedWithReminder() {
  const event = await insertEvent({ lineAccountId: world.account.id, reminderHoursBefore: 2, reminderMessageExtra: '会場は3階' });
  const slot = await insertSlot({ eventId: event.id });
  const booking = await insertBooking({ lineAccountId: world.account.id, eventId: event.id, slotId: slot.id, friendId: world.friend.id });
  const reminder = await insertReminder({ bookingId: booking.id });
  return { event, slot, booking, reminder };
}

describe('computeRemindersForBooking', () => {
  it('前日は JST 18:00、過去になるものは作らない', () => {
    const out = computeRemindersForBooking({
      starts_at_utc: '2030-05-10T03:00:00.000Z', // JST 12:00
      reminder_day_before_enabled: true,
      reminder_hours_before: 3,
      now: new Date('2030-05-01T00:00:00Z'),
    });
    expect(out).toEqual([
      { kind: 'day_before', scheduled_at: '2030-05-09T09:00:00.000Z' },
      { kind: 'hours_before', scheduled_at: '2030-05-10T00:00:00.000Z' },
    ]);
    expect(computeRemindersForBooking({ starts_at_utc: '2030-05-10T03:00:00.000Z', reminder_day_before_enabled: true, reminder_hours_before: 3, now: new Date('2030-05-10T01:00:00Z') })).toEqual([]);
  });
});

describe('processDueEventReminders', () => {
  it('2つの cron が同時に走っても1回だけ送り、retry key は行の id', async () => {
    const { reminder } = await confirmedWithReminder();
    const now = new Date();
    const [a, b] = await Promise.all([processDueEventReminders({ now, logger }), processDueEventReminders({ now, logger })]);
    expect(a.sent + b.sent).toBe(1);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers['x-line-retry-key']).toBe(reminder.id);
    expect(pushes[0]!.json().messages[0].text).toContain('あと 2 時間');
    expect(pushes[0]!.json().messages[0].text).toContain('会場は3階');
    expect(await testDb().select().from(messagesLog).where(eq(messagesLog.friendId, world.friend.id))).toHaveLength(1);
    const [row] = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.id, reminder.id));
    expect(row).toMatchObject({ status: 'sent', retryCount: 1 });
  });

  it('失敗は failed、3回目で failed_permanent', async () => {
    const { reminder } = await confirmedWithReminder();
    lineApi.on('POST', '/v2/bot/message/push', { status: 500, json: { message: 'boom' } });
    for (let i = 0; i < 3; i++) await processDueEventReminders({ now: new Date(), logger });
    const [row] = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.id, reminder.id));
    expect(row).toMatchObject({ status: 'failed_permanent', retryCount: 3 });
  });

  it('確定でない予約と、始まった枠は送らない', async () => {
    const { booking } = await confirmedWithReminder();
    await testDb().update(eventBookings).set({ status: 'cancelled' }).where(eq(eventBookings.id, booking.id));
    expect(await processDueEventReminders({ now: new Date(), logger })).toEqual({ sent: 0, failed: 0 });
  });
});

describe('runEventBookingExpirer', () => {
  it('24時間たった承認待ちを expired にし、リマインダを止め、期限切れの冪等キーを消す。通知は送らない', async () => {
    const event = await insertEvent({ lineAccountId: world.account.id, requiresApproval: 1 });
    const slot = await insertSlot({ eventId: event.id });
    const old = await insertBooking({
      lineAccountId: world.account.id,
      eventId: event.id,
      slotId: slot.id,
      friendId: world.friend.id,
      status: 'requested',
      requestedAt: hoursFromNow(-25),
    });
    const fresh = await insertBooking({
      lineAccountId: world.account.id,
      eventId: event.id,
      slotId: slot.id,
      friendId: world.friend.id,
      status: 'requested',
    });
    const reminder = await insertReminder({ bookingId: old.id });
    await testDb().insert(eventBookingIdempotencyKeys).values({
      key: 'expired-key',
      lineAccountId: world.account.id,
      friendId: world.friend.id,
      responseStatus: 201,
      responseBody: '{}',
      expiresAt: hoursFromNow(-1),
    });
    const now = new Date();
    const [r1, r2] = await Promise.all([runEventBookingExpirer({ now, logger }), runEventBookingExpirer({ now, logger })]);
    expect(r1.expired + r2.expired).toBe(1);
    expect(r1.idempotencyPurged + r2.idempotencyPurged).toBe(1);
    const rows = await testDb().select().from(eventBookings);
    expect(rows.find((r) => r.id === old.id)!.status).toBe('expired');
    expect(rows.find((r) => r.id === fresh.id)!.status).toBe('requested');
    const [rem] = await testDb().select().from(eventBookingReminders).where(eq(eventBookingReminders.id, reminder.id));
    expect(rem!.status).toBe('cancelled');
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });
});
