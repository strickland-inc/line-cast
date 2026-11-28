import { friends, meetConsultationReminders, meetConsultations, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { createJobContext } from '../../src/server/jobs/context';
import { processDueMeetConsultationReminders } from '../../src/server/meet';
import { call, createFriend, createLineAccount, createStaff, lineApi, setEnv, testDb } from '../helpers';
import type { FriendRow, LineAccountRow, StaffRow } from '../helpers/factories';

let member: StaffRow;
let account: LineAccountRow;
let friend: FriendRow;

beforeEach(async () => {
  member = await createStaff();
  account = await createLineAccount();
  friend = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
});

const quietLogger = { info() {}, warn() {}, error() {} };

function future(hours: number): string {
  return new Date(Date.now() + hours * 3600_000).toISOString();
}

async function register(body: Record<string, unknown>) {
  return call('POST', '/api/meet-consultations', { bearer: member.apiKey, json: body });
}

describe('/api/meet-consultations', () => {
  it('登録すると前日と1時間前のリマインダを作り、同じ externalEventId は更新する', async () => {
    const startsAt = future(48);
    const res = await register({ externalEventId: 'evt-1', friendId: friend.id, title: '相談', startsAt, endsAt: future(49), meetUrl: 'https://meet.google.com/abc-defg-hij' });
    expect(res.status).toBe(201);
    expect(res.json().data.reminders.map((r: { kind: string }) => r.kind)).toEqual(['day_before', 'hour_before']);

    // 開始まで1時間以内に変えると、前日の分は取り消す
    const again = await register({ externalEventId: 'evt-1', friendId: friend.id, title: '相談', startsAt: future(0.5), endsAt: future(1), meetUrl: 'https://meet.google.com/abc-defg-hij' });
    expect(again.json().data.id).toBe(res.json().data.id);
    const reminders = await testDb().select().from(meetConsultationReminders);
    expect(reminders.find((r) => r.kind === 'day_before')!.status).toBe('cancelled');
    expect(reminders.find((r) => r.kind === 'hour_before')!.status).toBe('pending');

    const list = await call('GET', '/api/meet-consultations', { bearer: member.apiKey });
    expect(list.json().data).toEqual([expect.objectContaining({ external_event_id: 'evt-1', display_name: friend.displayName, pending_reminders: 1 })]);
  });

  it('入力の誤りは文のまま 400、フォローしていない友だちは 404', async () => {
    const missing = await register({ friendId: friend.id });
    expect(missing.json()).toEqual({ success: false, error: 'externalEventId is required' });
    const badUrl = await register({ externalEventId: 'e', friendId: friend.id, title: 't', startsAt: future(2), endsAt: future(3), meetUrl: 'https://zoom.us/j/1' });
    expect(badUrl.json().error).toBe('meetUrl must be a Google Meet URL');
    const blocked = await createFriend({ isFollowing: 0 });
    const notFollowing = await register({ externalEventId: 'e', friendId: blocked.id, title: 't', startsAt: future(2), endsAt: future(3), meetUrl: 'https://meet.google.com/x' });
    expect(notFollowing.status).toBe(404);
    expect((await call('GET', '/api/meet-consultations?status=bad', { bearer: member.apiKey })).status).toBe(400);
  });

  it('DELETE は相談とリマインダを cancelled にする。無ければ 404。認証なしは 401', async () => {
    await register({ externalEventId: 'evt-2', friendId: friend.id, title: 't', startsAt: future(48), endsAt: future(49), meetUrl: 'https://meet.google.com/x' });
    const res = await call('DELETE', '/api/meet-consultations/evt-2', { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: null });
    const [row] = await testDb().select().from(meetConsultations);
    expect(row!.status).toBe('cancelled');
    expect((await call('DELETE', '/api/meet-consultations/none', { bearer: member.apiKey })).status).toBe(404);
    expect((await call('GET', '/api/meet-consultations')).status).toBe(401);
  });
});

describe('processDueMeetConsultationReminders', () => {
  it('2本同時に走っても1回だけ送り、retry key は行の id、messages_log に1行', async () => {
    await register({ externalEventId: 'evt-3', friendId: friend.id, title: 't', startsAt: future(0.5), endsAt: future(1), meetUrl: 'https://meet.google.com/x' });
    const ctx = await createJobContext({ logger: quietLogger });
    await Promise.all([processDueMeetConsultationReminders(ctx), processDueMeetConsultationReminders(ctx)]);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    const [reminder] = await testDb().select().from(meetConsultationReminders).where(eq(meetConsultationReminders.kind, 'hour_before'));
    expect(pushes[0]!.headers['x-line-retry-key']).toBe(reminder!.id);
    expect(pushes[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(pushes[0]!.json().messages[0].text).toContain('https://meet.google.com/x');
    expect(reminder!.status).toBe('sent');
    const logs = await testDb().select().from(messagesLog);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ source: 'meet', deliveryType: 'push', lineAccountId: account.id, friendId: friend.id });
  });

  it('失敗は failed にして数え、3回で選ばない', async () => {
    await register({ externalEventId: 'evt-4', friendId: friend.id, title: 't', startsAt: future(0.5), endsAt: future(1), meetUrl: 'https://meet.google.com/x' });
    lineApi.on('POST', '/v2/bot/message/push', { status: 500, json: { message: 'boom' } });
    const ctx = await createJobContext({ logger: quietLogger });
    for (let i = 0; i < 4; i++) await processDueMeetConsultationReminders(ctx);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(3);
    const [reminder] = await testDb().select().from(meetConsultationReminders);
    expect(reminder).toMatchObject({ status: 'failed', retryCount: 3 });
  });
});

describe('POST /api/meet-callback', () => {
  const body = (lineUserId: string) => ({
    line_user_id: lineUserId,
    session_id: 's1',
    status: 'completed',
    transcripts: [{ question_text: 'Q1', transcript: 'A1' }],
    requirements_doc: 'x'.repeat(1200),
  });

  it('共有秘密が無い・違う・env 未設定は 401', async () => {
    expect((await call('POST', '/api/meet-callback', { json: body(friend.lineUserId) })).status).toBe(401);
    expect((await call('POST', '/api/meet-callback', { json: body(friend.lineUserId), headers: { 'X-Meet-Callback-Secret': 'x' } })).status).toBe(401);
    setEnv({ MEET_CALLBACK_SECRET: 'right' });
    const wrong = await call('POST', '/api/meet-callback', { json: body(friend.lineUserId), headers: { 'X-Meet-Callback-Secret': 'wrong' } });
    expect(wrong.json()).toEqual({ success: false, error: 'Unauthorized' });
    // staff の API キーでも通らない（この経路は共有秘密だけ）
    expect((await call('POST', '/api/meet-callback', { json: body(friend.lineUserId), bearer: member.apiKey })).status).toBe(401);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });

  it('秘密が合えば Flex を送って記録し、metadata.meet_hearing に保存する', async () => {
    setEnv({ MEET_CALLBACK_SECRET: 'right' });
    const res = await call('POST', '/api/meet-callback', { json: body(friend.lineUserId), headers: { 'X-Meet-Callback-Secret': 'right' } });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    const [push] = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push!.json().messages[0]).toMatchObject({ type: 'flex', altText: 'ヒアリング結果' });
    expect(JSON.stringify(push!.json())).not.toContain('x'.repeat(1001));
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(JSON.parse(row!.metadata!).meet_hearing).toMatchObject({ session_id: 's1', status: 'completed' });
    expect(await testDb().select().from(messagesLog)).toHaveLength(1);
  });

  it('入力の誤り: line_user_id 無しは 400、transcripts 無しは 400、友だちが居なければ 404', async () => {
    setEnv({ MEET_CALLBACK_SECRET: 'right' });
    const headers = { 'X-Meet-Callback-Secret': 'right' };
    expect((await call('POST', '/api/meet-callback', { json: {}, headers })).json()).toEqual({ success: false, error: 'line_user_id required' });
    expect((await call('POST', '/api/meet-callback', { json: { line_user_id: friend.lineUserId }, headers })).status).toBe(400);
    expect((await call('POST', '/api/meet-callback', { json: body('Unone'), headers })).json()).toEqual({ success: false, error: 'friend not found' });
  });
});
