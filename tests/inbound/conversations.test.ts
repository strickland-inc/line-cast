import { describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount, testD1 } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { logMessage, makeChat, makeTag, tagFriend } from './crm-fixtures';

const bearer = FAKE_ENV_KEY;

/** strftime('%s', …) で比べるので、時差の付かない素の UTC の文字列で書く */
function utcHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
}

describe('GET /api/conversations', () => {
  it('最後の受信が最後の手動送信より新しいフォロー中の友だちを、受信が古い順に返す', async () => {
    const account = await createLineAccount({ name: 'デモアカウント' });
    const waitingLong = await createFriend({ lineAccountId: account.id, displayName: 'A' });
    const waitingShort = await createFriend({ displayName: 'B' });
    const answered = await createFriend();
    const resolved = await createFriend();
    const blocked = await createFriend({ isFollowing: 0 });
    const tag = await makeTag({ name: '見込み' });
    await tagFriend(waitingLong.id, tag.id);

    await logMessage({ friendId: waitingLong.id, content: '長く待っています', createdAt: utcHoursAgo(5) });
    await logMessage({ friendId: waitingLong.id, content: 'postback', source: 'postback', createdAt: utcHoursAgo(1) });
    await logMessage({ friendId: waitingShort.id, content: '短い', createdAt: utcHoursAgo(2) });
    await logMessage({ friendId: answered.id, createdAt: utcHoursAgo(3) });
    await logMessage({ friendId: answered.id, direction: 'outgoing', source: 'manual', createdAt: utcHoursAgo(2) });
    await logMessage({ friendId: resolved.id, createdAt: utcHoursAgo(3) });
    await makeChat({ friendId: resolved.id, status: 'resolved' });
    await logMessage({ friendId: blocked.id, createdAt: utcHoursAgo(3) });

    const res = await call('GET', '/api/conversations', { bearer });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.total).toBe(2);
    expect(data.items.map((i: { friendId: string }) => i.friendId)).toEqual([waitingLong.id, waitingShort.id]);
    expect(data.items[0]).toMatchObject({
      lineUserId: waitingLong.lineUserId,
      displayName: 'A',
      lineAccountId: account.id,
      lineAccountName: 'デモアカウント',
      lastIncomingPreview: '長く待っています',
      lastIncomingType: 'text',
      tags: ['見込み'],
    });
    expect(data.items[0].hoursSince).toBeCloseTo(5, 0);

    const filtered = await call('GET', `/api/conversations?minHoursSince=3&lineAccountId=${account.id}`, { bearer });
    expect(filtered.json().data.items.map((i: { friendId: string }) => i.friendId)).toEqual([waitingLong.id]);
    const max = await call('GET', '/api/conversations?maxHoursSince=3', { bearer });
    expect(max.json().data.items.map((i: { friendId: string }) => i.friendId)).toEqual([waitingShort.id]);
  });

  it('失敗しても例外の文を返さない', async () => {
    // 表を消して SQL を失敗させる
    testD1().sqlite.exec('PRAGMA foreign_keys = OFF; DROP TABLE chats;');
    const res = await call('GET', '/api/conversations', { bearer });
    expect(res.status).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'Internal server error' });
    const one = await call('GET', '/api/conversations/x', { bearer });
    expect(one.status).toBe(404);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/conversations')).status).toBe(401);
  });
});

describe('GET /api/conversations/:friendId', () => {
  it('やり取りを古い順に返し、source が無い行は推す', async () => {
    const friend = await createFriend();
    const tag = await makeTag({ name: 'VIP' });
    await tagFriend(friend.id, tag.id);
    const a = await logMessage({ friendId: friend.id, source: null, createdAt: '2026-01-01T00:00:00.000+09:00' });
    const b = await logMessage({ friendId: friend.id, direction: 'outgoing', source: null, deliveryType: 'reply', createdAt: '2026-01-02T00:00:00.000+09:00' });
    const c = await logMessage({ friendId: friend.id, direction: 'outgoing', source: null, createdAt: '2026-01-03T00:00:00.000+09:00' });
    const res = await call('GET', `/api/conversations/${friend.id}`, { bearer });
    const data = res.json().data;
    expect(data.friend).toEqual({
      friendId: friend.id,
      lineUserId: friend.lineUserId,
      displayName: friend.displayName,
      lineAccountId: null,
      lineAccountName: null,
      isFollowing: true,
      tags: ['VIP'],
    });
    expect(data.messages.map((m: { id: string; source: string }) => [m.id, m.source])).toEqual([
      [a.id, 'user'],
      [b.id, 'auto_reply'],
      [c.id, 'manual'],
    ]);
    expect(data.messages[1]).toMatchObject({ deliveryType: 'reply', broadcastId: null, scenarioStepId: null });

    const before = await call('GET', `/api/conversations/${friend.id}?limit=1&before=${encodeURIComponent('2026-01-02T12:00:00+09:00')}`, { bearer });
    expect(before.json().data.messages.map((m: { id: string }) => m.id)).toEqual([b.id]);
  });

  it('無ければ 404、未認証は 401', async () => {
    const res = await call('GET', '/api/conversations/nope', { bearer });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'friend not found' });
    expect((await call('GET', '/api/conversations/nope')).status).toBe(401);
  });
});
