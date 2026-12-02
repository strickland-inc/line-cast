import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { processDueReminders, runExpirer } from '../../src/server/booking/salon-jobs';
import { createJobContext, type JobContext } from '../../src/server/jobs/context';
import { lineApi, testDb } from '../helpers';
import { insertBooking, jstDay, jstToUtc, rows, salonFixture, type SalonFixture } from './salon-fixtures';

let f: SalonFixture;
const silent = { info: () => {}, warn: () => {}, error: () => {} };
const ctx = (now = new Date()): Promise<JobContext> => createJobContext({ now, logger: silent, sleep: async () => {} });

beforeEach(async () => {
  f = await salonFixture();
});

async function dueReminder(kind: 'day_before' | 'hours_before' = 'day_before', status = 'pending') {
  const bookingId = await insertBooking(f, { status: 'confirmed', startsAt: jstToUtc(jstDay(1), '15:00') });
  const id = crypto.randomUUID();
  await testDb().run(sql`
    INSERT INTO booking_reminders (id, booking_id, kind, scheduled_at, status)
    VALUES (${id}, ${bookingId}, ${kind}, ${new Date(Date.now() - 60_000).toISOString()}, ${status})`);
  return { id, bookingId };
}

describe('processDueReminders', () => {
  it('期限の来たリマインダを送り、sent にし、retry key に reminder の id を付ける', async () => {
    const { id } = await dueReminder();
    const result = await processDueReminders(await ctx());
    expect(result).toMatchObject({ sent: 1, failed: 0 });
    const push = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push).toHaveLength(1);
    expect(push[0]!.headers['x-line-retry-key']).toBe(id);
    expect(push[0]!.json().messages[0].text).toContain('明日のご予約のお知らせです。');
    expect(await rows(sql`SELECT status FROM booking_reminders WHERE id = ${id}`)).toEqual([{ status: 'sent' }]);
    expect(await rows(sql`SELECT source FROM messages_log`)).toEqual([{ source: 'booking' }]);
  });

  it('cron が2本同時に走っても1回だけ送る', async () => {
    await dueReminder('hours_before');
    const [a, b] = await Promise.all([processDueReminders(await ctx()), processDueReminders(await ctx())]);
    expect(a.sent + b.sent).toBe(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
    expect(await rows(sql`SELECT id FROM messages_log`)).toHaveLength(1);
  });

  it('確保したまま落ちた行は、10 分の期限のあとに同じ retry key で送り直す', async () => {
    const { id } = await dueReminder();
    const lease = new Date(Date.now() + 10 * 60_000).toISOString();
    await testDb().run(sql`UPDATE booking_reminders SET scheduled_at = ${lease} WHERE id = ${id}`);
    expect(await processDueReminders(await ctx())).toMatchObject({ sent: 0 });
    expect(await processDueReminders(await ctx(new Date(Date.now() + 11 * 60_000)))).toMatchObject({ sent: 1 });
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.headers['x-line-retry-key']).toBe(id);
  });

  it('失敗は failed、3回目で failed_permanent、それ以降は選ばない', async () => {
    const { id } = await dueReminder();
    lineApi.on('POST', '/v2/bot/message/push', { status: 500, json: { message: 'boom' } });
    for (let i = 0; i < 4; i++) await processDueReminders(await ctx());
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(3);
    const [row] = await rows<{ status: string; retry_count: number; last_error: string }>(sql`SELECT status, retry_count, last_error FROM booking_reminders WHERE id = ${id}`);
    expect(row).toMatchObject({ status: 'failed_permanent', retry_count: 3 });
    expect(row!.last_error).toContain('500');
  });

  it('confirmed でない予約と取り消したリマインダは送らない', async () => {
    const { bookingId } = await dueReminder();
    await testDb().run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${bookingId}`);
    await dueReminder('day_before', 'cancelled');
    expect(await processDueReminders(await ctx())).toMatchObject({ sent: 0 });
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });
});

describe('runExpirer', () => {
  it('24 時間を過ぎた requested を expired にして知らせ、期限切れの冪等キーを消す', async () => {
    const stale = await insertBooking(f, { requestedAt: new Date(Date.now() - 25 * 3600_000).toISOString() });
    const fresh = await insertBooking(f, { startsAt: jstToUtc(jstDay(5), '10:00') });
    await testDb().run(sql`
      INSERT INTO booking_idempotency_keys (key, line_account_id, friend_id, response_status, response_body, expires_at)
      VALUES ('old', ${f.account.id}, ${f.friend.id}, 201, '{}', ${new Date(Date.now() - 1000).toISOString()}),
             ('new', ${f.account.id}, ${f.friend.id}, 201, '{}', ${new Date(Date.now() + 60_000).toISOString()})`);
    const result = await runExpirer(await ctx());
    expect(result).toEqual({ expired: 1, idempotencyPurged: 1 });
    expect(await rows(sql`SELECT id, status FROM bookings ORDER BY status`)).toEqual(
      expect.arrayContaining([
        { id: stale, status: 'expired' },
        { id: fresh, status: 'requested' },
      ]),
    );
    const push = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push).toHaveLength(1);
    expect(push[0]!.json().messages[0].text).toContain('期限切れになりました');
    expect(await rows(sql`SELECT key FROM booking_idempotency_keys`)).toEqual([{ key: 'new' }]);
  });

  it('2本同時でも通知は1回', async () => {
    await insertBooking(f, { requestedAt: new Date(Date.now() - 25 * 3600_000).toISOString() });
    const [a, b] = await Promise.all([runExpirer(await ctx()), runExpirer(await ctx())]);
    expect(a.expired + b.expired).toBe(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
  });
});
