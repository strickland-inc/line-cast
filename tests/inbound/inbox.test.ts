import { describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { jstMinutesAgo, logMessage, makeAutoReply, makeChat, makeFormSubmission } from './crm-fixtures';

const bearer = FAKE_ENV_KEY;

describe('GET /api/inbox/unanswered', () => {
  it('auto reply の返信の証拠とキーワードに一致した受信を飛ばし、新しい順に返す', async () => {
    const account = await createLineAccount({ name: '本店' });
    const older = await createFriend({ lineAccountId: account.id, displayName: '山田' });
    const newer = await createFriend({ displayName: '佐藤' });
    const replied = await createFriend();
    const manual = await createFriend();
    const resolved = await createFriend();
    await makeAutoReply({ keyword: '予約', matchType: 'contains' });

    await logMessage({ friendId: older.id, content: '質問があります', createdAt: jstMinutesAgo(60) });
    await logMessage({ friendId: older.id, content: '予約したい', createdAt: jstMinutesAgo(30) });
    await logMessage({ friendId: newer.id, messageType: 'image', content: '{}', createdAt: jstMinutesAgo(10) });
    // 自動返信の証拠（5 秒以内の auto_reply の reply）
    const at = new Date(Date.now() - 20 * 60_000);
    const jst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, -1) + '+09:00';
    await logMessage({ friendId: replied.id, content: 'こんにちは', createdAt: jst(at) });
    await logMessage({ friendId: replied.id, direction: 'outgoing', source: 'auto_reply', deliveryType: 'reply', createdAt: jst(new Date(at.getTime() + 2000)) });
    await logMessage({ friendId: manual.id, createdAt: jstMinutesAgo(30) });
    await logMessage({ friendId: manual.id, direction: 'outgoing', source: 'manual', createdAt: jstMinutesAgo(20) });
    await logMessage({ friendId: resolved.id, createdAt: jstMinutesAgo(30) });
    await makeChat({ friendId: resolved.id, status: 'resolved' });

    const res = await call('GET', '/api/inbox/unanswered', { bearer });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ total: 2, page: 1, pageSize: 50 });
    expect(data.rows.map((r: { friendId: string }) => r.friendId)).toEqual([newer.id, older.id]);
    expect(data.rows[1]).toMatchObject({
      displayName: '山田',
      accountId: account.id,
      accountName: '本店',
      lastIncomingContent: '質問があります',
      lastIncomingType: 'text',
      lastManualAt: null,
    });
    expect(data.rows[0].accountName).toBe('(未分類)');

    const q = await call('GET', `/api/inbox/unanswered?q=${encodeURIComponent('山田')}&pageSize=5000`, { bearer });
    expect(q.json().data).toMatchObject({ total: 1, pageSize: 2000 });
    const wait = await call('GET', '/api/inbox/unanswered?minWaitMinutes=45', { bearer });
    expect(wait.json().data.rows.map((r: { friendId: string }) => r.friendId)).toEqual([older.id]);
    const acc = await call('GET', `/api/inbox/unanswered?account=${account.id}&page=2&pageSize=1`, { bearer });
    expect(acc.json().data).toMatchObject({ total: 1, page: 2, rows: [] });
  });

  it('件数とアカウント別、いちばん長い待ち時間を返す', async () => {
    const a = await createFriend();
    const b = await createFriend();
    await logMessage({ friendId: a.id, createdAt: jstMinutesAgo(90) });
    await logMessage({ friendId: b.id, createdAt: jstMinutesAgo(10) });
    const res = await call('GET', '/api/inbox/unanswered/count', { bearer });
    const data = res.json().data;
    expect(data.total).toBe(2);
    expect(data.byAccount).toEqual([{ accountId: '__unassigned__', accountName: '(未分類)', count: 2 }]);
    expect(data.oldestWaitMinutes).toBeGreaterThanOrEqual(89);
  });

  it('未返信が無ければ 0 と null', async () => {
    const res = await call('GET', '/api/inbox/unanswered/count', { bearer });
    expect(res.json()).toEqual({ success: true, data: { total: 0, byAccount: [], oldestWaitMinutes: null } });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/inbox/unanswered')).status).toBe(401);
    expect((await call('GET', '/api/inbox/unanswered/count')).status).toBe(401);
  });
});

describe('GET /api/inbox/activity-digest', () => {
  it('直近の新しい友だち、受信、フォームの回答と未返信をまとめる', async () => {
    const friend = await createFriend({ createdAt: jstMinutesAgo(30).replace('+09:00', '') });
    await createFriend({ createdAt: jstMinutesAgo(600).replace('+09:00', '') });
    await logMessage({ friendId: friend.id, content: '新着', createdAt: jstMinutesAgo(20) });
    await makeFormSubmission(friend.id, { q: 'ok' });
    const res = await call('GET', '/api/inbox/activity-digest?hours=2', { bearer });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.window.hours).toBe(2);
    expect(data.summary).toMatchObject({
      newFriends: 1,
      incomingMessages: 1,
      formSubmissions: 1,
      bookingRequests: 0,
      eventBookingRequests: 0,
      unansweredTotal: 1,
      totalNewActions: 3,
    });
    expect(data.newActions.friends).toEqual({ items: [expect.objectContaining({ id: friend.id, accountName: '(未分類)' })], truncated: false });
    expect(data.newActions.formSubmissions.items[0].data).toEqual({ q: 'ok' });
    expect(data.unanswered).toMatchObject({ total: 1, truncated: false });
  });

  it('hours が範囲の外なら 400', async () => {
    for (const hours of ['0', '169', '1.5', 'x']) {
      const res = await call('GET', `/api/inbox/activity-digest?hours=${hours}`, { bearer });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error: 'hours must be an integer between 1 and 168' });
    }
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/inbox/activity-digest')).status).toBe(401);
  });
});
