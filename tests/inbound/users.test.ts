import { engagementEvents, formSubmissions, forms, friends, users } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { ensureDefaultMileageProgram } from '../../src/server/mileage/events';
import { resetDuplicatesCache, resetUsersGroupedCache } from '../../src/server/users';
import { call, createFriend, createLineAccount, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { OWNER_ADMIN_ONLY, keys, pictureUrl } from './ops-fixtures';

beforeEach(() => {
  resetUsersGroupedCache();
  resetDuplicatesCache();
});

async function makeUser(values: Partial<typeof users.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(users)
    .values({ id: crypto.randomUUID(), ...values })
    .returning();
  return row!;
}

describe('/api/users の役割', () => {
  const routes = [
    ['GET', '/api/users'],
    ['POST', '/api/users'],
    ['GET', '/api/users/u1'],
    ['PUT', '/api/users/u1'],
    ['DELETE', '/api/users/u1'],
    ['POST', '/api/users/u1/link'],
    ['GET', '/api/users/u1/accounts'],
    ['POST', '/api/users/match'],
    ['GET', '/api/users-grouped'],
  ] as const;
  it.each(routes)('%s %s は未認証 401、staff は 403', async (method, path) => {
    const json = method === 'POST' || method === 'PUT' ? {} : undefined;
    expect((await call(method, path, { json })).status).toBe(401);
    const k = await keys();
    const res = await call(method, path, { bearer: k.staff, json });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(OWNER_ADMIN_ONLY);
  });
});

describe('/api/users の CRUD', () => {
  it('作って、読んで、変えて、消す', async () => {
    const k = await keys();
    const created = await call('POST', '/api/users', { bearer: k.admin, json: { email: 'a@example.test', displayName: '太郎' } });
    expect(created.status).toBe(201);
    const user = created.json().data;
    expect(user).toMatchObject({ email: 'a@example.test', phone: null, externalId: null, displayName: '太郎' });

    const list = await call('GET', '/api/users', { bearer: k.admin });
    expect(list.json().data).toEqual([user]);
    expect((await call('GET', `/api/users/${user.id}`, { bearer: k.admin })).json().data).toEqual(user);

    const updated = await call('PUT', `/api/users/${user.id}`, { bearer: k.owner, json: { phone: '090', email: null } });
    expect(updated.json().data).toMatchObject({ phone: '090', email: null, displayName: '太郎' });

    expect((await call('DELETE', `/api/users/${user.id}`, { bearer: k.owner })).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(users)).toEqual([]);
    // 存在しなくても成功
    expect((await call('DELETE', '/api/users/none', { bearer: k.owner })).status).toBe(200);
  });

  it('無いユーザーは 404 `User not found`', async () => {
    for (const method of ['GET', 'PUT'] as const) {
      const res = await call(method, '/api/users/none', { bearer: FAKE_ENV_KEY, json: method === 'PUT' ? {} : undefined });
      expect(res.status).toBe(404);
      expect(res.json()).toEqual({ success: false, error: 'User not found' });
    }
  });

  it('マイルの行動から参照されているユーザーの削除は 409', async () => {
    const user = await makeUser();
    await ensureDefaultMileageProgram();
    await testDb().insert(engagementEvents).values({
      id: 'e1',
      programId: 'default',
      idempotencyKey: 'k1',
      eventType: 'x',
      source: 'test',
      actorUserId: user.id,
      occurredAt: '2026-01-01',
      createdAt: '2026-01-01',
    });
    const res = await call('DELETE', `/api/users/${user.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(409);
  });

  it('本文が JSON でなければ 400', async () => {
    const res = await call('POST', '/api/users', { bearer: FAKE_ENV_KEY, body: '{', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect(res.json().success).toBe(false);
  });
});

describe('POST /api/users/:id/link と GET /api/users/:id/accounts', () => {
  it('友だちを結び、結ばれた友だちを返す', async () => {
    const user = await makeUser();
    const friend = await createFriend({ isFollowing: 0 });
    const res = await call('POST', `/api/users/${user.id}/link`, { bearer: FAKE_ENV_KEY, json: { friendId: friend.id } });
    expect(res.json()).toEqual({ success: true, data: null });
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(row!.userId).toBe(user.id);
    const accounts = await call('GET', `/api/users/${user.id}/accounts`, { bearer: FAKE_ENV_KEY });
    expect(accounts.json().data).toEqual([{ id: friend.id, lineUserId: friend.lineUserId, displayName: friend.displayName, isFollowing: false }]);
  });

  it('friendId が無ければ 400', async () => {
    const res = await call('POST', '/api/users/u1/link', { bearer: FAKE_ENV_KEY, json: {} });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'friendId is required' });
  });
});

describe('POST /api/users/match', () => {
  it('email を先に、無ければ phone で探す。無ければ 404', async () => {
    const byEmail = await makeUser({ email: 'm@example.test' });
    const byPhone = await makeUser({ phone: '080' });
    expect((await call('POST', '/api/users/match', { bearer: FAKE_ENV_KEY, json: { email: 'm@example.test', phone: '080' } })).json().data.id).toBe(byEmail.id);
    expect((await call('POST', '/api/users/match', { bearer: FAKE_ENV_KEY, json: { email: 'x@example.test', phone: '080' } })).json().data.id).toBe(byPhone.id);
    const missing = await call('POST', '/api/users/match', { bearer: FAKE_ENV_KEY, json: {} });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'User not found' });
  });
});

describe('GET /api/users-grouped', () => {
  async function setup() {
    const a1 = await createLineAccount({ name: 'A1' });
    const a2 = await createLineAccount({ name: 'A2' });
    const p1 = await createFriend({ lineAccountId: a1.id, displayName: '山田', pictureUrl: pictureUrl('tok1'), metadata: JSON.stringify({ x_username: 'yamada' }), updatedAt: '2026-01-01T00:00:00.000' });
    const p1b = await createFriend({ lineAccountId: a2.id, displayName: '山田B', pictureUrl: pictureUrl('tok1', 'profile'), updatedAt: '2026-01-02T00:00:00.000' });
    const solo = await createFriend({ lineAccountId: a2.id, displayName: '佐藤', updatedAt: '2026-01-03T00:00:00.000' });
    const [form] = await testDb().insert(forms).values({ id: crypto.randomUUID(), name: 'f' }).returning();
    await testDb().insert(formSubmissions).values({ id: crypto.randomUUID(), formId: form!.id, friendId: solo.id, data: JSON.stringify({ メールアドレス: 's@example.test', tel: '070' }) });
    return { a1, a2, p1, p1b, solo };
  }

  it('同一人物をまとめ、アカウントの多い人を先に並べる', async () => {
    const { a1, p1, p1b, solo } = await setup();
    const res = await call('GET', '/api/users-grouped', { bearer: FAKE_ENV_KEY });
    const data = res.json().data;
    expect(data).toMatchObject({ total: 2, page: 1, pageSize: 50 });
    expect(data.rows[0]).toMatchObject({
      identityKeyKind: 'url_token',
      displayName: '山田B',
      xUsername: 'yamada',
      isDuplicate: true,
    });
    expect(data.rows[0].accounts.map((a: { friendId: string }) => a.friendId)).toEqual([p1b.id, p1.id]);
    expect(data.rows[0].accounts[1]).toMatchObject({ accountId: a1.id, accountName: 'A1', isFollowing: true });
    expect(data.rows[1]).toMatchObject({ identityKey: `solo:${solo.id}`, identityKeyKind: 'solo', emails: ['s@example.test'], phones: ['070'] });
  });

  it('onlyDups・account・q・pageSize で絞る。pageSize は 1〜200 に寄せる', async () => {
    const { a1 } = await setup();
    const get = async (qs: string) => (await call('GET', `/api/users-grouped?${qs}`, { bearer: FAKE_ENV_KEY })).json().data;
    expect((await get('onlyDups=1')).total).toBe(1);
    expect((await get(`account=${a1.id}`)).total).toBe(1);
    expect((await get('q=@yamada')).total).toBe(1);
    expect((await get('q=s@example')).rows[0].displayName).toBe('佐藤');
    expect(await get('pageSize=500&page=2')).toMatchObject({ pageSize: 200, page: 2, rows: [] });
    expect(await get('pageSize=abc&page=x')).toMatchObject({ pageSize: 50, page: 1 });
  });

  it('5 分はメモリの集計を使い、refresh=1 で取り直す', async () => {
    const { a1 } = await setup();
    expect((await call('GET', '/api/users-grouped', { bearer: FAKE_ENV_KEY })).json().data.total).toBe(2);
    await createFriend({ lineAccountId: a1.id });
    expect((await call('GET', '/api/users-grouped', { bearer: FAKE_ENV_KEY })).json().data.total).toBe(2);
    expect((await call('GET', '/api/users-grouped?refresh=1', { bearer: FAKE_ENV_KEY })).json().data.total).toBe(3);
  });
});

describe('GET /api/duplicates/stats', () => {
  it('アカウント間の重複を数える', async () => {
    const a1 = await createLineAccount({ name: 'A1' });
    const a2 = await createLineAccount({ name: 'A2' });
    await createFriend({ lineAccountId: a1.id, pictureUrl: pictureUrl('same') });
    await createFriend({ lineAccountId: a2.id, pictureUrl: pictureUrl('same') });
    await createFriend({ lineAccountId: a2.id });
    // 無効なアカウントの友だちは数えない
    const off = await createLineAccount({ isActive: 0 });
    await createFriend({ lineAccountId: off.id, pictureUrl: pictureUrl('same') });

    const k = await keys();
    const res = await call('GET', '/api/duplicates/stats', { bearer: k.staff });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({
      totalFollowing: 3,
      uniquePeople: 2,
      friendDups: 1,
      duplicateGroups: 1,
      wastedPerBroadcastYen: 3,
      msgUnitYen: 3,
    });
    expect(data.perAccount).toEqual([
      { accountId: a1.id, accountName: 'A1', friends: 1, dups: 1, dupRate: 1 },
      { accountId: a2.id, accountName: 'A2', friends: 2, dups: 1, dupRate: 0.5 },
    ]);
    expect(data.pairwiseOverlap).toEqual(
      expect.arrayContaining([
        { fromAccountId: a1.id, toAccountId: a2.id, overlap: 1 },
        { fromAccountId: a2.id, toAccountId: a1.id, overlap: 1 },
      ]),
    );
    expect(typeof data.computedAt).toBe('string');
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/duplicates/stats')).status).toBe(401);
  });
});
