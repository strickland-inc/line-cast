import { broadcasts, friendTags, friends } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount, lineApi, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { OWNER_ADMIN_ONLY, keys, logMessage, makeAutoReply, makeAutomation, makeBroadcast, makeTag, pictureUrl, tagFriend } from './ops-fixtures';

const ALL = [
  ['POST', '/api/admin/refresh-profiles'],
  ['POST', '/api/admin/broadcasts/b1/reset-to-draft'],
  ['POST', '/api/admin/tag-leak-check'],
  ['POST', '/api/admin/content-leak-check'],
  ['POST', '/api/admin/broadcast-coverage'],
  ['POST', '/api/admin/tag-remove-content-dups'],
  ['GET', '/api/admin/auto-reply-stats'],
  ['GET', '/api/admin/recent-messages'],
  ['GET', '/api/admin/automations-summary'],
  ['GET', '/api/admin/friend-debug/f1'],
] as const;

describe('/api/admin/* の認証と役割', () => {
  it.each(ALL)('%s %s は未認証 401、staff は 403', async (method, path) => {
    const json = method === 'POST' ? {} : undefined;
    expect((await call(method, path, { json })).status).toBe(401);
    const k = await keys();
    const res = await call(method, path, { bearer: k.staff, json });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(OWNER_ADMIN_ONLY);
  });

  it('admin は通る', async () => {
    const k = await keys();
    expect((await call('GET', '/api/admin/automations-summary', { bearer: k.admin })).status).toBe(200);
  });
});

describe('POST /api/admin/refresh-profiles', () => {
  it('フォロー中の友だちだけ、アカウントのトークンで取り直す。404 は notFound', async () => {
    const account = await createLineAccount();
    const a = await createFriend({ lineAccountId: account.id, lineUserId: 'Ua', displayName: 'old' });
    const b = await createFriend({ lineUserId: 'Ub' });
    await createFriend({ lineUserId: 'Uc', isFollowing: 0 });
    lineApi.on('GET', '/v2/bot/profile/Ua', { json: { userId: 'Ua', displayName: 'new', pictureUrl: 'https://p/x' } });
    lineApi.on('GET', '/v2/bot/profile/Ub', { status: 404, json: { message: 'Not found' } });

    const res = await call('POST', '/api/admin/refresh-profiles?limit=2', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ offset: 0, limit: 2, processed: 2, updated: 1, notFound: 1, otherErrors: 0, hasMore: true, nextOffset: 2 });
    const [rowA] = await testDb().select().from(friends).where(eq(friends.id, a.id));
    expect(rowA).toMatchObject({ displayName: 'new', pictureUrl: 'https://p/x', statusMessage: null });
    expect(lineApi.calls('GET', '/v2/bot/profile/Ua')[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(lineApi.calls('GET', '/v2/bot/profile/Ub')[0]!.headers.authorization).toBe('Bearer test-env-channel-token');
    expect(b.id).toBeTruthy();
  });

  it('accountId で絞る。終わりは hasMore=false', async () => {
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id });
    await createFriend();
    const res = await call('POST', `/api/admin/refresh-profiles?accountId=${account.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json().data).toMatchObject({ processed: 1, limit: 100, hasMore: false, nextOffset: null });
  });

  it('offset が負か数でなければ 400', async () => {
    for (const offset of ['-1', 'abc']) {
      const res = await call('POST', `/api/admin/refresh-profiles?offset=${offset}`, { bearer: FAKE_ENV_KEY });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error: 'invalid offset' });
    }
  });
});

describe('POST /api/admin/broadcasts/:id/reset-to-draft', () => {
  it('送信の痕跡が無ければ draft に戻す', async () => {
    const b = await makeBroadcast({ batchOffset: 3, totalCount: 10 });
    const res = await call('POST', `/api/admin/broadcasts/${b.id}/reset-to-draft`, { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: { id: b.id, changes: 1 } });
    const [row] = await testDb().select().from(broadcasts).where(eq(broadcasts.id, b.id));
    expect(row).toMatchObject({ status: 'draft', batchOffset: 0, totalCount: 0 });
  });

  it('痕跡か messages_log があれば 409、無ければ 404', async () => {
    const sent = await makeBroadcast({ successCount: 1 });
    expect((await call('POST', `/api/admin/broadcasts/${sent.id}/reset-to-draft`, { bearer: FAKE_ENV_KEY })).status).toBe(409);
    const logged = await makeBroadcast();
    const friend = await createFriend();
    await logMessage({ friendId: friend.id, broadcastId: logged.id });
    const res = await call('POST', `/api/admin/broadcasts/${logged.id}/reset-to-draft`, { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(409);
    expect(res.json().error).toBe('messages_log has 1 entries — refusing to reset (would lose send trace)');
    const missing = await call('POST', '/api/admin/broadcasts/none/reset-to-draft', { bearer: FAKE_ENV_KEY });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'broadcast not found' });
  });
});

/** 同じ画像の token を持つ2人（別アカウント）と、別人1人 */
async function people() {
  const [acc1, acc2] = [await createLineAccount({ name: 'A1' }), await createLineAccount({ name: 'A2' })];
  const p1a = await createFriend({ lineAccountId: acc1.id, pictureUrl: pictureUrl('person1') });
  const p1b = await createFriend({ lineAccountId: acc2.id, pictureUrl: pictureUrl('person1', 'profile') });
  const p2 = await createFriend({ lineAccountId: acc2.id });
  return { acc1, acc2, p1a, p1b, p2 };
}

describe('POST /api/admin/tag-leak-check', () => {
  it('2組のタグの両方にいる同一人物を数える（キーは snake_case）', async () => {
    const { p1a, p1b, p2 } = await people();
    const a = await makeTag({ name: 'A' });
    const b = await makeTag({ name: 'B' });
    await tagFriend(p1a.id, a.id);
    await tagFriend(p2.id, a.id);
    await tagFriend(p1b.id, b.id);
    const res = await call('POST', '/api/admin/tag-leak-check', { bearer: FAKE_ENV_KEY, json: { tagsA: ['A'], tagsB: ['B'] } });
    expect(res.json()).toEqual({ success: true, data: { unique_a: 2, unique_b: 1, leaked: 1 } });
  });

  it('配列でなければ 400、空の配列も 400', async () => {
    const bad = await call('POST', '/api/admin/tag-leak-check', { bearer: FAKE_ENV_KEY, json: { tagsA: 'A', tagsB: [] } });
    expect(bad.json()).toEqual({ success: false, error: 'tagsA/tagsB must be string arrays' });
    const empty = await call('POST', '/api/admin/tag-leak-check', { bearer: FAKE_ENV_KEY, json: { tagsA: [], tagsB: ['B'] } });
    expect(empty.status).toBe(400);
    expect(empty.json()).toEqual({ success: false, error: 'tagsA/tagsB must not be empty' });
  });
});

describe('content-leak-check・broadcast-coverage・tag-remove-content-dups', () => {
  it('タグの中で、その文字列を受けた人を同じ行と同一人物で数える', async () => {
    const { p1a, p1b, p2 } = await people();
    const tag = await makeTag({ name: 'rest' });
    await tagFriend(p1a.id, tag.id);
    await tagFriend(p2.id, tag.id);
    // p1a と同一人物の p1b が別アカウントで受け取っている
    await logMessage({ friendId: p1b.id, content: 'https://video.example/launch' });

    const leak = await call('POST', '/api/admin/content-leak-check', {
      bearer: FAKE_ENV_KEY,
      json: { tagName: 'rest', contentSubstring: 'video.example' },
    });
    expect(leak.json()).toEqual({ success: true, data: { unique_in_tag: 2, same_friend_overlap: 0, person_overlap: 1 } });

    const coverage = await call('POST', '/api/admin/broadcast-coverage', {
      bearer: FAKE_ENV_KEY,
      json: { tagName: 'rest', contentSubstring: 'video.example' },
    });
    const data = coverage.json().data;
    expect(data.person).toEqual({ unique_total: 2, unique_received: 1, unique_not_received: 1 });
    expect(data.perAccount).toEqual(
      expect.arrayContaining([expect.objectContaining({ account_name: 'A2', friends_total: 2, friends_received: 1 })]),
    );
    expect(data.tagLeakBreakdown).toEqual(
      expect.arrayContaining([expect.objectContaining({ account_name: 'A1', rest_unique: 1, same_friend_dup: 0, person_dup: 1 })]),
    );

    const removed = await call('POST', '/api/admin/tag-remove-content-dups', {
      bearer: FAKE_ENV_KEY,
      json: { tagName: 'rest', contentSubstring: 'video.example' },
    });
    expect(removed.json()).toEqual({ success: true, data: { tagName: 'rest', removedRows: 1 } });
    const left = await testDb().select().from(friendTags);
    expect(left.map((r) => r.friendId)).toEqual([p2.id]);
  });

  it.each(['/api/admin/content-leak-check', '/api/admin/broadcast-coverage', '/api/admin/tag-remove-content-dups'])(
    '%s は contentSubstring が無ければ 400',
    async (path) => {
      const res = await call('POST', path, { bearer: FAKE_ENV_KEY, json: { tagName: 'rest' } });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error: 'tagName + contentSubstring required' });
    },
  );
});

describe('GET /api/admin/auto-reply-stats', () => {
  it('キーワードの受信と自動応答の送信を、アカウント別に数える。sinceDate は JST', async () => {
    const account = await createLineAccount({ name: 'Main' });
    const friend = await createFriend({ lineAccountId: account.id });
    await makeAutoReply({ keyword: '料金' });
    await logMessage({ friendId: friend.id, direction: 'incoming', content: '料金' });
    await logMessage({ friendId: friend.id, direction: 'outgoing', source: 'auto_reply', lineAccountId: account.id });
    await logMessage({ friendId: friend.id, direction: 'outgoing', source: 'automation' });

    const res = await call('GET', '/api/admin/auto-reply-stats?days=7', { bearer: FAKE_ENV_KEY });
    const data = res.json().data;
    expect(data.days).toBe(7);
    expect(data.sinceDate).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+09:00$/);
    const expected = new Date(Date.now() + 9 * 3600_000 - 7 * 86400_000).toISOString().slice(0, 16);
    expect(data.sinceDate.slice(0, 16)).toBe(expected);
    expect(data.incomingByAccount).toEqual([{ accountId: account.id, accountName: 'Main', keyword: '料金', incomingCount: 1 }]);
    expect(data.outgoingByAccount).toEqual(
      expect.arrayContaining([
        { accountId: account.id, accountName: 'Main', source: 'auto_reply', outgoingCount: 1 },
        { accountId: null, accountName: '(null/legacy)', source: 'automation', outgoingCount: 1 },
      ]),
    );
  });

  it('days が数でなければ 30', async () => {
    const res = await call('GET', '/api/admin/auto-reply-stats?days=x', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    expect(res.json().data.days).toBe(30);
  });
});

describe('GET /api/admin/recent-messages', () => {
  it('新しい順に、先頭 80 字の preview を返す', async () => {
    const account = await createLineAccount({ name: 'Main' });
    const friend = await createFriend({ displayName: '花子' });
    await logMessage({ friendId: friend.id, content: 'x'.repeat(100), createdAt: '2026-01-01T00:00:00.000', lineAccountId: account.id });
    await logMessage({ friendId: friend.id, content: 'new', createdAt: '2026-01-02T00:00:00.000' });
    const res = await call('GET', '/api/admin/recent-messages?limit=1', { bearer: FAKE_ENV_KEY });
    expect(res.json().data).toEqual([
      expect.objectContaining({ preview: 'new', accountId: null, accountName: '(null)', friendName: '花子', friendId: friend.id }),
    ]);
    const all = await call('GET', '/api/admin/recent-messages', { bearer: FAKE_ENV_KEY });
    expect(all.json().data[1]).toMatchObject({ preview: 'x'.repeat(80), accountName: 'Main' });
  });
});

describe('GET /api/admin/automations-summary と friend-debug', () => {
  it('自動化の要約にキーワードと先頭 80 字のアクションを入れる', async () => {
    const account = await createLineAccount({ name: 'Main' });
    await makeAutomation({ name: 'r1', conditions: JSON.stringify({ keyword_exact: 'hi' }), actions: '[]', lineAccountId: account.id });
    await makeAutomation({ name: 'r2', conditions: 'broken', isActive: 0 });
    const res = await call('GET', '/api/admin/automations-summary', { bearer: FAKE_ENV_KEY });
    const data = res.json().data;
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'r1', keyword: 'hi', accountName: 'Main', isActive: true, actionsPreview: '[]' }),
        expect.objectContaining({ name: 'r2', keyword: null, accountName: '(全アカ)', isActive: false }),
      ]),
    );
  });

  it('友だちの生の値。無ければ friend:null の 200', async () => {
    const account = await createLineAccount({ name: 'Main' });
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('GET', `/api/admin/friend-debug/${friend.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json().data).toEqual({
      friend: {
        id: friend.id,
        display_name: friend.displayName,
        line_user_id: friend.lineUserId,
        line_account_id: account.id,
        is_following: 1,
        user_id: null,
      },
      accountName: 'Main',
    });
    const missing = await call('GET', '/api/admin/friend-debug/none', { bearer: FAKE_ENV_KEY });
    expect(missing.json()).toEqual({ success: true, data: { friend: null, accountName: null } });
  });
});
