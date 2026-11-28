import { friendReminderDeliveries, friendReminders, messagesLog, reminderSteps, reminders } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { createJobContext } from '../../src/server/jobs';
import { processReminderDeliveries, reminderStepRetryKey } from '../../src/server/reminders';
import { call, createFriend, createLineAccount, createStaff, lineApi, monthlyLimitReply, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const owner = { bearer: FAKE_ENV_KEY };
const PUSH = '/v2/bot/message/push';

async function seedReminder(values: Partial<typeof reminders.$inferInsert> = {}) {
  const [row] = await testDb().insert(reminders).values({ id: crypto.randomUUID(), name: 'R', ...values }).returning();
  return row!;
}

async function seedStep(reminderId: string, values: Partial<typeof reminderSteps.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(reminderSteps)
    .values({ id: crypto.randomUUID(), reminderId, offsetMinutes: 0, messageType: 'text', messageContent: 'お知らせ', ...values })
    .returning();
  return row!;
}

async function seedEnrollment(friendId: string, reminderId: string, targetDate = '2026-01-01T09:00:00+09:00') {
  const [row] = await testDb().insert(friendReminders).values({ id: crypto.randomUUID(), friendId, reminderId, targetDate }).returning();
  return row!;
}

const ctxAt = (iso: string) => createJobContext({ now: new Date(iso), sleep: async () => {} });

describe('/api/reminders', () => {
  it('POST は lineAccountId を同じ INSERT で保存し、GET はそのアカウントの行だけ返す', async () => {
    const acc = await createLineAccount();
    const res = await call('POST', '/api/reminders', { ...owner, json: { name: '前日', description: 'd', lineAccountId: acc.id } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(Object.keys(data).sort()).toEqual(['createdAt', 'id', 'name']);
    const [row] = await testDb().select().from(reminders).where(eq(reminders.id, data.id));
    expect(row!.lineAccountId).toBe(acc.id);

    await seedReminder({ name: 'global' });
    const all = await call('GET', '/api/reminders', owner);
    expect(all.json().data).toHaveLength(2);
    const scoped = await call('GET', `/api/reminders?lineAccountId=${acc.id}`, owner);
    expect(scoped.json().data).toEqual([
      { id: data.id, name: '前日', description: 'd', isActive: true, createdAt: row!.createdAt, updatedAt: row!.updatedAt },
    ]);
  });

  it('書き込みは owner・admin だけ。staff は読めるが 403。name が無ければ 400、未認証は 401', async () => {
    const staff = await createStaff({ role: 'staff' });
    const admin = await createStaff({ role: 'admin' });
    const denied = await call('POST', '/api/reminders', { bearer: staff.apiKey, json: { name: 'x' } });
    expect(denied.status).toBe(403);
    expect(denied.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect(await testDb().select().from(reminders)).toHaveLength(0);
    expect((await call('GET', '/api/reminders', { bearer: staff.apiKey })).status).toBe(200);
    expect((await call('POST', '/api/reminders', { bearer: admin.apiKey, json: { name: 'x' } })).status).toBe(201);
    const bad = await call('POST', '/api/reminders', { ...owner, json: {} });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'name is required' });
    expect((await call('GET', '/api/reminders')).status).toBe(401);
  });

  it('GET :id はステップを offset の順で返し、PUT・DELETE も通る', async () => {
    const r = await seedReminder();
    await seedStep(r.id, { offsetMinutes: 60, messageContent: 'later' });
    await seedStep(r.id, { offsetMinutes: -60, messageContent: 'before' });
    const detail = (await call('GET', `/api/reminders/${r.id}`, owner)).json().data;
    expect(detail.steps.map((s: { messageContent: string }) => s.messageContent)).toEqual(['before', 'later']);
    expect(detail.steps[0]).toMatchObject({ reminderId: r.id, offsetMinutes: -60, messageType: 'text' });
    expect((await call('GET', '/api/reminders/nope', owner)).json()).toEqual({ success: false, error: 'Reminder not found' });

    const put = await call('PUT', `/api/reminders/${r.id}`, { ...owner, json: { name: '改名', isActive: false } });
    expect(put.json()).toEqual({ success: true, data: { id: r.id, name: '改名', isActive: false } });
    expect((await call('PUT', '/api/reminders/nope', { ...owner, json: { name: 'x' } })).json()).toEqual({ success: false, error: 'Not found' });

    expect((await call('DELETE', `/api/reminders/${r.id}`, owner)).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(reminders)).toHaveLength(0);
    expect((await call('DELETE', '/api/reminders/nope', owner)).status).toBe(200);
  });
});

describe('staff の権限', () => {
  it('PUT・DELETE・ステップの追加と削除は 403 で何も変えない。読むのと、友だち1人の登録と取り消しは通る', async () => {
    const staff = await createStaff({ role: 'staff' });
    const as = { bearer: staff.apiKey };
    const r = await seedReminder({ name: '元の名前' });
    const step = await seedStep(r.id);
    const friend = await createFriend();

    expect((await call('GET', `/api/reminders/${r.id}`, as)).status).toBe(200);
    expect((await call('PUT', `/api/reminders/${r.id}`, { ...as, json: { name: '改名', isActive: false } })).status).toBe(403);
    expect((await call('POST', `/api/reminders/${r.id}/steps`, { ...as, json: { offsetMinutes: 0, messageType: 'text', messageContent: 'x' } })).status).toBe(403);
    expect((await call('DELETE', `/api/reminders/${r.id}/steps/${step.id}`, as)).status).toBe(403);
    expect((await call('DELETE', `/api/reminders/${r.id}`, as)).status).toBe(403);
    const [row] = await testDb().select().from(reminders).where(eq(reminders.id, r.id));
    expect(row).toMatchObject({ name: '元の名前', isActive: 1 });
    expect(await testDb().select().from(reminderSteps)).toHaveLength(1);

    const enroll = await call('POST', `/api/reminders/${r.id}/enroll/${friend.id}`, { ...as, json: { targetDate: '2026-12-24' } });
    expect(enroll.status).toBe(201);
    expect((await call('DELETE', `/api/friend-reminders/${enroll.json().data.id}`, as)).status).toBe(200);
  });

  it('admin は書き込める', async () => {
    const admin = await createStaff({ role: 'admin' });
    const as = { bearer: admin.apiKey };
    const r = await seedReminder();
    expect((await call('PUT', `/api/reminders/${r.id}`, { ...as, json: { name: '改名' } })).status).toBe(200);
    const added = await call('POST', `/api/reminders/${r.id}/steps`, { ...as, json: { offsetMinutes: 0, messageType: 'text', messageContent: 'x' } });
    expect(added.status).toBe(201);
    expect((await call('DELETE', `/api/reminders/${r.id}/steps/${added.json().data.id}`, as)).status).toBe(200);
    expect((await call('DELETE', `/api/reminders/${r.id}`, as)).status).toBe(200);
    expect(await testDb().select().from(reminders)).toHaveLength(0);
  });
});

describe('/api/reminders/:id/steps', () => {
  it('201 で足し、入力の誤りは 400、リマインダが無ければ 404', async () => {
    const r = await seedReminder();
    const res = await call('POST', `/api/reminders/${r.id}/steps`, { ...owner, json: { offsetMinutes: -1440, messageType: 'text', messageContent: '明日です' } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ reminderId: r.id, offsetMinutes: -1440, messageType: 'text' });
    expect(res.json().data.messageContent).toBeUndefined();

    const missing = await call('POST', `/api/reminders/${r.id}/steps`, { ...owner, json: { messageType: 'text' } });
    expect(missing.json()).toEqual({ success: false, error: 'offsetMinutes, messageType, messageContent are required' });
    expect((await call('POST', `/api/reminders/${r.id}/steps`, { ...owner, json: { offsetMinutes: 0, messageType: 'video', messageContent: 'x' } })).status).toBe(400);
    expect((await call('POST', '/api/reminders/nope/steps', { ...owner, json: { offsetMinutes: 0, messageType: 'text', messageContent: 'x' } })).status).toBe(404);
    expect((await call('POST', `/api/reminders/${r.id}/steps`, { json: {} })).status).toBe(401);
  });

  it('DELETE はそのリマインダのステップだけを消す', async () => {
    const a = await seedReminder();
    const b = await seedReminder();
    const stepOfB = await seedStep(b.id);
    expect((await call('DELETE', `/api/reminders/${a.id}/steps/${stepOfB.id}`, owner)).status).toBe(200);
    expect(await testDb().select().from(reminderSteps)).toHaveLength(1);
    expect((await call('DELETE', `/api/reminders/${b.id}/steps/${stepOfB.id}`, owner)).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(reminderSteps)).toHaveLength(0);
  });
});

describe('登録と取り消し', () => {
  it('POST enroll、GET /api/friends/:id/reminders、DELETE /api/friend-reminders/:id', async () => {
    const r = await seedReminder();
    const friend = await createFriend();
    const res = await call('POST', `/api/reminders/${r.id}/enroll/${friend.id}`, { ...owner, json: { targetDate: '2026-12-24' } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toEqual({ id: data.id, friendId: friend.id, reminderId: r.id, targetDate: '2026-12-24', status: 'active' });

    const list = (await call('GET', `/api/friends/${friend.id}/reminders`, owner)).json().data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: data.id, targetDate: '2026-12-24', status: 'active' });

    expect((await call('DELETE', `/api/friend-reminders/${data.id}`, owner)).json()).toEqual({ success: true, data: null });
    const [row] = await testDb().select().from(friendReminders).where(eq(friendReminders.id, data.id));
    expect(row!.status).toBe('cancelled');
    expect((await call('DELETE', '/api/friend-reminders/nope', owner)).status).toBe(200);
  });

  it('targetDate の欠けと不正は 400、無いリマインダ・友だちは 404、未認証は 401', async () => {
    const r = await seedReminder();
    const friend = await createFriend();
    expect((await call('POST', `/api/reminders/${r.id}/enroll/${friend.id}`, { ...owner, json: {} })).json()).toEqual({
      success: false,
      error: 'targetDate is required',
    });
    expect((await call('POST', `/api/reminders/${r.id}/enroll/${friend.id}`, { ...owner, json: { targetDate: 'someday' } })).status).toBe(400);
    expect((await call('POST', `/api/reminders/nope/enroll/${friend.id}`, { ...owner, json: { targetDate: '2026-01-01' } })).status).toBe(404);
    expect((await call('POST', `/api/reminders/${r.id}/enroll/nope`, { ...owner, json: { targetDate: '2026-01-01' } })).json()).toEqual({
      success: false,
      error: 'Friend not found',
    });
    expect((await call('GET', `/api/friends/${friend.id}/reminders`)).status).toBe(401);
    expect((await call('DELETE', '/api/friend-reminders/x')).status).toBe(401);
  });
});

describe('processReminderDeliveries', () => {
  it('時刻の来たステップだけを、友だちのアカウントから retry key つきで1回送り、記録する', async () => {
    const acc = await createLineAccount();
    const friend = await createFriend({ lineAccountId: acc.id, isFollowing: 1 });
    const r = await seedReminder();
    const due = await seedStep(r.id, { offsetMinutes: -60, messageContent: '1時間前' });
    await seedStep(r.id, { offsetMinutes: 60, messageContent: '1時間後' });
    const fr = await seedEnrollment(friend.id, r.id, '2026-01-01T10:00:00+09:00');

    const result = await processReminderDeliveries(await ctxAt('2026-01-01T09:30:00+09:00'));
    expect(result).toMatchObject({ due: 1, sent: 1, failed: 0, completed: 0 });
    const pushes = lineApi.calls('POST', PUSH);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers.authorization).toBe(`Bearer ${acc.channelAccessToken}`);
    expect(pushes[0]!.headers['x-line-retry-key']).toBe(await reminderStepRetryKey(fr.id, due.id));
    expect(pushes[0]!.json()).toEqual({ to: friend.lineUserId, messages: [{ type: 'text', text: '1時間前' }] });

    const [log] = await testDb().select().from(messagesLog);
    expect(log).toMatchObject({ friendId: friend.id, source: 'reminder', lineAccountId: acc.id, direction: 'outgoing', content: '1時間前' });

    // 同じ時刻にもう一度走っても送らない
    await processReminderDeliveries(await ctxAt('2026-01-01T09:30:00+09:00'));
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
  });

  it('cron が2本重なっても1回だけ送る', async () => {
    const friend = await createFriend({ isFollowing: 1 });
    const r = await seedReminder();
    await seedStep(r.id);
    await seedEnrollment(friend.id, r.id);
    const [a, b] = await Promise.all([ctxAt('2026-01-02T00:00:00Z'), ctxAt('2026-01-02T00:00:00Z')]);
    await Promise.all([processReminderDeliveries(a), processReminderDeliveries(b)]);
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
    expect(await testDb().select().from(messagesLog)).toHaveLength(1);
  });

  it('追従していない友だちは印を付けずに飛ばし、全ステップを送ったら completed にする', async () => {
    const blocked = await createFriend({ isFollowing: 0 });
    const friend = await createFriend({ isFollowing: 1 });
    const r = await seedReminder();
    await seedStep(r.id, { offsetMinutes: 0 });
    await seedStep(r.id, { offsetMinutes: 10 });
    const skipped = await seedEnrollment(blocked.id, r.id);
    const done = await seedEnrollment(friend.id, r.id);

    const result = await processReminderDeliveries(await ctxAt('2026-01-02T00:00:00Z'));
    expect(result).toMatchObject({ due: 2, sent: 2, completed: 1 });
    expect(lineApi.calls('POST', PUSH).every((c) => c.json().to === friend.lineUserId)).toBe(true);
    const rows = await testDb().select().from(friendReminders);
    expect(rows.find((x) => x.id === done.id)!.status).toBe('completed');
    expect(rows.find((x) => x.id === skipped.id)!.status).toBe('active');
    const marks = await testDb().select().from(friendReminderDeliveries).where(eq(friendReminderDeliveries.friendReminderId, skipped.id));
    expect(marks).toHaveLength(0);
  });

  it('取り消した登録と無効なリマインダは送らない', async () => {
    const friend = await createFriend({ isFollowing: 1 });
    const off = await seedReminder({ isActive: 0 });
    await seedStep(off.id);
    await seedEnrollment(friend.id, off.id);
    const r = await seedReminder();
    await seedStep(r.id);
    const cancelled = await seedEnrollment(friend.id, r.id);
    await testDb().update(friendReminders).set({ status: 'cancelled' }).where(eq(friendReminders.id, cancelled.id));
    await processReminderDeliveries(await ctxAt('2026-01-02T00:00:00Z'));
    expect(lineApi.calls('POST', PUSH)).toHaveLength(0);
  });

  it('送り直せる失敗は claim を外して次の回に送り、月間上限の 429 はその回を止める', async () => {
    const friend = await createFriend({ isFollowing: 1 });
    const other = await createFriend({ isFollowing: 1 });
    const r = await seedReminder();
    await seedStep(r.id);
    await seedEnrollment(friend.id, r.id);
    await seedEnrollment(other.id, r.id);

    lineApi.once('POST', PUSH, monthlyLimitReply());
    const first = await processReminderDeliveries(await ctxAt('2026-01-02T00:00:00Z'));
    expect(first).toMatchObject({ sent: 0, failed: 1 });
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
    expect(await testDb().select().from(friendReminderDeliveries)).toHaveLength(0);

    lineApi.once('POST', PUSH, { status: 500, json: { message: 'oops' } });
    const second = await processReminderDeliveries(await ctxAt('2026-01-02T00:05:00Z'));
    expect(second).toMatchObject({ sent: 1, failed: 1 });
    expect(await testDb().select().from(friendReminderDeliveries)).toHaveLength(1);

    const third = await processReminderDeliveries(await ctxAt('2026-01-02T00:10:00Z'));
    expect(third).toMatchObject({ sent: 1, failed: 0 });
    expect(await testDb().select().from(friendReminderDeliveries)).toHaveLength(2);
  });

  it('LINE の確定した 4xx は claim を残して送り直さない', async () => {
    const friend = await createFriend({ isFollowing: 1 });
    const r = await seedReminder();
    await seedStep(r.id);
    await seedEnrollment(friend.id, r.id);
    lineApi.on('POST', PUSH, { status: 400, json: { message: 'Invalid' } });
    await processReminderDeliveries(await ctxAt('2026-01-02T00:00:00Z'));
    await processReminderDeliveries(await ctxAt('2026-01-02T00:05:00Z'));
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
    expect(await testDb().select().from(messagesLog)).toHaveLength(0);
  });
});
