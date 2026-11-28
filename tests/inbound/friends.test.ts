import { friendTags, friends, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createLineAccount, createStaff, lineApi, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { jstMinutesAgo, logMessage, makeChat, makeFormSubmission, makeTag, tagFriend } from './crm-fixtures';

const UNAUTHORIZED = { success: false, error: 'Unauthorized' };
const bearer = FAKE_ENV_KEY;

describe('GET /api/friends', () => {
  it('一覧を新しい順に返し、タグを付け、ページングの項目を揃える', async () => {
    const a = await createFriend({ createdAt: '2026-01-01T00:00:00.000' });
    const b = await createFriend({ createdAt: '2026-01-02T00:00:00.000', metadata: '{"plan":"pro"}' });
    const tag = await makeTag({ name: 'VIP' });
    await tagFriend(b.id, tag.id);
    const res = await call('GET', '/api/friends?limit=1&offset=0', { bearer });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ total: 2, page: 1, limit: 1, hasNextPage: true });
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      id: b.id,
      lineUserId: b.lineUserId,
      isFollowing: true,
      metadata: { plan: 'pro' },
      lineAccountId: null,
      tags: [{ id: tag.id, name: 'VIP', color: tag.color, createdAt: tag.createdAt }],
    });
    const oldest = await call('GET', '/api/friends?sort=oldest', { bearer });
    expect(oldest.json().data.items.map((f: { id: string }) => f.id)).toEqual([a.id, b.id]);
  });

  it('tagId・lineAccountId・metadata.<key> で絞る', async () => {
    const account = await createLineAccount();
    const tag = await makeTag();
    const tagged = await createFriend({ lineAccountId: account.id, metadata: '{"city":"京都"}' });
    await createFriend({ metadata: '{"city":"大阪"}' });
    await tagFriend(tagged.id, tag.id);
    for (const q of [`tagId=${tag.id}`, `lineAccountId=${account.id}`, `metadata.city=${encodeURIComponent('京都')}`]) {
      const res = await call('GET', `/api/friends?${q}`, { bearer });
      expect(res.json().data.items.map((f: { id: string }) => f.id)).toEqual([tagged.id]);
      expect(res.json().data.total).toBe(1);
    }
  });

  it('search は完全一致、前方一致、語頭、部分一致の順に並べる', async () => {
    const sub = await createFriend({ displayName: 'Ashura', createdAt: '2026-01-04T00:00:00.000' });
    const word = await createFriend({ displayName: '山田　Shun', createdAt: '2026-01-03T00:00:00.000' });
    const prefix = await createFriend({ displayName: 'Shuji', createdAt: '2026-01-02T00:00:00.000' });
    const exact = await createFriend({ displayName: 'Shu', createdAt: '2026-01-01T00:00:00.000' });
    const res = await call('GET', '/api/friends?search=shu', { bearer });
    expect(res.json().data.items.map((f: { id: string }) => f.id)).toEqual([exact.id, prefix.id, word.id, sub.id]);
  });

  it('includeChatStatus=true で対応状態、最新の受信、進行中のシナリオを足す。handled=unhandled は unread だけ', async () => {
    const unread = await createFriend();
    const quiet = await createFriend();
    await makeChat({ friendId: unread.id, status: 'unread' });
    await logMessage({ friendId: unread.id, content: '質問です', createdAt: jstMinutesAgo(5) });
    await logMessage({ friendId: unread.id, direction: 'outgoing', source: 'broadcast', deliveryType: 'test', createdAt: jstMinutesAgo(1) });
    const res = await call('GET', '/api/friends?includeChatStatus=true', { bearer });
    const items = res.json().data.items as Array<Record<string, unknown>>;
    const row = items.find((i) => i.id === unread.id)!;
    expect(row).toMatchObject({
      chatStatus: 'unread',
      handled: false,
      firstTrackedLinkName: null,
      latestIncomingMessage: { content: '質問です', messageType: 'text' },
      latestOutgoingAt: null,
      activeScenario: null,
    });
    expect(items.find((i) => i.id === quiet.id)).toMatchObject({ chatStatus: 'resolved', handled: true });

    const unhandled = await call('GET', '/api/friends?handled=unhandled', { bearer });
    expect(unhandled.json().data.items.map((f: { id: string }) => f.id)).toEqual([unread.id]);
  });

  it('includeTags=false でも tags: [] を付ける', async () => {
    const friend = await createFriend();
    await tagFriend(friend.id, (await makeTag()).id);
    const res = await call('GET', '/api/friends?includeTags=false', { bearer });
    expect(res.json().data.items[0].tags).toEqual([]);
  });

  it('数でない limit は既定の 50 にする', async () => {
    await createFriend();
    const res = await call('GET', '/api/friends?limit=abc', { bearer });
    expect(res.json().data.limit).toBe(50);
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/friends');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('GET /api/friends/count と /ref-stats', () => {
  it('lineAccountId ありはフォロー中だけ、無しはブロック済みも含む', async () => {
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id });
    await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    await createFriend();
    expect((await call('GET', `/api/friends/count?lineAccountId=${account.id}`, { bearer })).json()).toEqual({ success: true, data: { count: 1 } });
    expect((await call('GET', '/api/friends/count', { bearer })).json()).toEqual({ success: true, data: { count: 3 } });
  });

  it('流入コード別に数える', async () => {
    await createFriend({ refCode: 'ad' });
    await createFriend({ refCode: 'ad', isFollowing: 0 });
    await createFriend({ refCode: 'sns' });
    await createFriend();
    const res = await call('GET', '/api/friends/ref-stats', { bearer });
    expect(res.json()).toEqual({
      success: true,
      data: { routes: [{ refCode: 'ad', friendCount: 2 }, { refCode: 'sns', friendCount: 1 }], totalWithRef: 3 },
    });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/friends/count')).status).toBe(401);
    expect((await call('GET', '/api/friends/ref-stats')).status).toBe(401);
  });
});

describe('GET /api/friends/:id', () => {
  it('タグとフォームの回答を付ける', async () => {
    const friend = await createFriend();
    const tag = await makeTag();
    await tagFriend(friend.id, tag.id);
    const { form, submission } = await makeFormSubmission(friend.id, { q: 'yes' });
    const res = await call('GET', `/api/friends/${friend.id}`, { bearer });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({
      id: friend.id,
      tags: [{ id: tag.id }],
      formSubmissions: [{ id: submission.id, formId: form.id, formName: form.name, fields: [{ name: 'q', label: 'Q' }], data: { q: 'yes' } }],
    });
  });

  it('staff の役割でも読める。無ければ 404', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await call('GET', '/api/friends/nope', { bearer: staff.apiKey });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Friend not found' });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/friends/x')).status).toBe(401);
  });
});

describe('GET /api/friends/:id/mileage', () => {
  it('残高と履歴を返す（履歴が無ければ 0）', async () => {
    const friend = await createFriend();
    const res = await call('GET', `/api/friends/${friend.id}/mileage?limit=500`, { bearer });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({
      summary: { programId: 'default', programName: 'Harnessマイル', available: 0, pending: 0, lifetimeEarned: 0, spent: 0 },
      history: [],
    });
  });

  it('無ければ 404、未認証は 401', async () => {
    expect((await call('GET', '/api/friends/nope/mileage', { bearer })).json()).toEqual({ success: false, error: 'Friend not found' });
    expect((await call('GET', '/api/friends/nope/mileage')).status).toBe(401);
  });
});

describe('POST・DELETE /api/friends/:id/tags', () => {
  it('staff の役割で付けて外せる', async () => {
    const staff = await createStaff({ role: 'staff' });
    const friend = await createFriend();
    const tag = await makeTag();
    const res = await call('POST', `/api/friends/${friend.id}/tags`, { bearer: staff.apiKey, json: { tagId: tag.id } });
    expect(res.status).toBe(201);
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(1);

    const del = await call('DELETE', `/api/friends/${friend.id}/tags/${tag.id}`, { bearer: staff.apiKey });
    expect(del.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(0);
  });

  it('cookie のセッションでも付けられる', async () => {
    const staff = await createStaff();
    const friend = await createFriend();
    const tag = await makeTag();
    const res = await call('POST', `/api/friends/${friend.id}/tags`, { ...cookieSession(staff.apiKey), json: { tagId: tag.id } });
    expect(res.status).toBe(201);
  });

  it('tagId が無ければ 400', async () => {
    const friend = await createFriend();
    const res = await call('POST', `/api/friends/${friend.id}/tags`, { bearer, json: {} });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'tagId is required' });
  });

  it('未認証は 401', async () => {
    expect((await call('POST', '/api/friends/x/tags', { json: { tagId: 't' } })).status).toBe(401);
    expect((await call('DELETE', '/api/friends/x/tags/t')).status).toBe(401);
  });
});

describe('PUT /api/friends/:id/metadata', () => {
  it('浅くマージし、null の項目は消す', async () => {
    const friend = await createFriend({ metadata: '{"a":1,"b":2}' });
    const res = await call('PUT', `/api/friends/${friend.id}/metadata`, { bearer, json: { b: null, c: 'x' } });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ id: friend.id, metadata: { a: 1, c: 'x' }, tags: [] });
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(JSON.parse(row!.metadata)).toEqual({ a: 1, c: 'x' });
  });

  it('無ければ 404、オブジェクトでなければ 400、未認証は 401', async () => {
    expect((await call('PUT', '/api/friends/nope/metadata', { bearer, json: { a: 1 } })).status).toBe(404);
    const friend = await createFriend();
    const bad = await call('PUT', `/api/friends/${friend.id}/metadata`, { bearer, json: [1, 2] });
    expect(bad.status).toBe(400);
    expect(bad.json().success).toBe(false);
    expect((await call('PUT', `/api/friends/${friend.id}/metadata`, { json: {} })).status).toBe(401);
  });
});

describe('GET・POST /api/friends/:id/messages', () => {
  it('新しい 200 件を古い順に返し、test 配信を除く', async () => {
    const friend = await createFriend();
    const first = await logMessage({ friendId: friend.id, createdAt: '2026-01-01T00:00:00.000+09:00' });
    await logMessage({ friendId: friend.id, direction: 'outgoing', deliveryType: 'test', createdAt: '2026-01-02T00:00:00.000+09:00' });
    const last = await logMessage({ friendId: friend.id, direction: 'outgoing', source: 'manual', createdAt: '2026-01-03T00:00:00.000+09:00' });
    const res = await call('GET', `/api/friends/${friend.id}/messages`, { bearer });
    expect(res.json().data.map((m: { id: string }) => m.id)).toEqual([first.id, last.id]);
    expect(res.json().data[0]).toEqual({ id: first.id, direction: 'incoming', messageType: 'text', content: 'hello', createdAt: first.createdAt });
  });

  it('友だちのアカウントのトークンで push し、manual で記録する', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/friends/${friend.id}/messages`, { bearer, json: { content: 'こんにちは' } });
    expect(res.status).toBe(200);
    const messageId = res.json().data.messageId;
    const [push] = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(push!.json()).toEqual({ to: friend.lineUserId, messages: [{ type: 'text', text: 'こんにちは' }] });
    const [log] = await testDb().select().from(messagesLog).where(eq(messagesLog.id, messageId));
    expect(log).toMatchObject({ direction: 'outgoing', source: 'manual', content: 'こんにちは', lineAccountId: account.id });
  });

  it('割り当てたアカウントが無効なら送らずに 500 で止める', async () => {
    const account = await createLineAccount({ isActive: 0 });
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/friends/${friend.id}/messages`, { bearer, json: { content: 'x' } });
    expect(res.status).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'LINE account credentials are unavailable' });
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });

  it('content が無ければ 400、友だちが無ければ 404、未認証は 401', async () => {
    const friend = await createFriend();
    expect((await call('POST', `/api/friends/${friend.id}/messages`, { bearer, json: {} })).json()).toEqual({
      success: false,
      error: 'content is required',
    });
    expect((await call('POST', '/api/friends/nope/messages', { bearer, json: { content: 'x' } })).status).toBe(404);
    expect((await call('GET', `/api/friends/${friend.id}/messages`)).status).toBe(401);
  });
});
