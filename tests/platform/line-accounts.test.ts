import { accountSettings, friends, lineAccounts, poolAccounts, trafficPools } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { FAKE_ENV_KEY } from '../helpers/env';
import { call, createFriend, createLineAccount, createStaff, lineApi, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';

let owner: StaffRow;
let admin: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  owner = await createStaff({ role: 'owner' });
  admin = await createStaff({ role: 'admin' });
  member = await createStaff({ role: 'staff' });
});

async function readAccount(id: string) {
  const [row] = await testDb().select().from(lineAccounts).where(eq(lineAccounts.id, id));
  return row;
}

describe('GET /api/line-accounts', () => {
  it('LINE のプロフィールと集計をつけ、秘密を含めず display_order 順に返す', async () => {
    const second = await createLineAccount({ name: 'B', displayOrder: 2 });
    const first = await createLineAccount({ name: 'A', displayOrder: 1, isActive: 0 });
    await createFriend({ lineAccountId: first.id });
    await createFriend({ lineAccountId: first.id, isFollowing: 0 });
    lineApi.on('GET', '/v2/bot/info', (req) =>
      req.headers.authorization === `Bearer ${first.channelAccessToken}`
        ? { json: { displayName: 'Bot A', pictureUrl: 'https://img.test/a.png', basicId: '@a' } }
        : { status: 500, json: {} },
    );

    const res = await call('GET', '/api/line-accounts', { bearer: member.apiKey });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.map((a: { id: string }) => a.id)).toEqual([first.id, second.id]);
    expect(data[0]).toMatchObject({
      name: 'A',
      isActive: false,
      displayName: 'Bot A',
      pictureUrl: 'https://img.test/a.png',
      basicId: '@a',
      stats: { friendCount: 1, activeScenarios: 0, messagesThisMonth: 0 },
    });
    // プロフィールの取得に失敗したアカウントは名前で代える
    expect(data[1]).toMatchObject({ displayName: 'B', pictureUrl: null, basicId: null });
    expect(JSON.stringify(data)).not.toContain('test-account-token');
    expect(data[0]).not.toHaveProperty('channelAccessToken');
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/line-accounts');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Unauthorized' });
  });
});

describe('GET /api/line-accounts/delivery-health', () => {
  it('残量、フォロワーの前日比、quotaAlert を返す', async () => {
    const account = await createLineAccount();
    await createLineAccount({ isActive: 0 });
    lineApi.on('GET', '/v2/bot/message/quota', { json: { type: 'limited', value: 1000 } });
    lineApi.on('GET', '/v2/bot/message/quota/consumption', { json: { totalUsage: 950 } });
    let calls = 0;
    lineApi.on('GET', '/v2/bot/insight/followers', () => {
      calls += 1;
      // 1 回目が前日、2 回目が前々日（並列なので順は決め打ちしない）
      return calls === 1
        ? { json: { status: 'ready', followers: 120, targetedReaches: 100, blocks: 10 } }
        : { json: { status: 'ready', followers: 110, targetedReaches: 95, blocks: 8 } };
    });

    const res = await call('GET', '/api/line-accounts/delivery-health', { bearer: member.apiKey });
    expect(res.status).toBe(200);
    const { insightDate, accounts } = res.json().data;
    expect(insightDate).toMatch(/^\d{8}$/);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      lineAccountId: account.id,
      quota: { type: 'limited', limit: 1000, consumption: 950, remaining: 50 },
      // 残り 50 < 配信できる 100 人
      quotaAlert: true,
      insight: { status: 'ready', date: insightDate },
      messagesThisMonth: 0,
      errors: [],
    });
    expect(Math.abs(accounts[0].insight.followersDelta)).toBe(10);
    const dates = lineApi.calls('GET', '/v2/bot/insight/followers').map((r) => new URL(r.url).searchParams.get('date'));
    expect(dates).toContain(insightDate);
  });

  it('一部の取得に失敗しても null と errors で返す', async () => {
    await createLineAccount();
    lineApi.on('GET', '/v2/bot/message/quota', { status: 401, json: { message: 'invalid token' } });
    lineApi.on('GET', '/v2/bot/message/quota/consumption', { status: 401, json: {} });
    lineApi.on('GET', '/v2/bot/insight/followers', { json: { status: 'unready' } });

    const res = await call('GET', '/api/line-accounts/delivery-health', { bearer: member.apiKey });
    expect(res.status).toBe(200);
    const [account] = res.json().data.accounts;
    expect(account.quota).toEqual({ type: null, limit: null, consumption: null, remaining: null });
    expect(account.quotaAlert).toBe(false);
    expect(account.insight).toMatchObject({ status: 'unready', date: null, followers: null });
    expect(account.errors).toEqual(['quota', 'consumption']);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/line-accounts/delivery-health')).status).toBe(401);
  });
});

describe('GET /api/line-accounts/:id', () => {
  it('owner と admin には秘密を末尾4字に伏せて返す', async () => {
    const account = await createLineAccount({ loginChannelSecret: 'login-secret-9876' });
    for (const who of [owner, admin]) {
      const res = await call('GET', `/api/line-accounts/${account.id}`, { bearer: who.apiKey });
      expect(res.status).toBe(200);
      expect(res.json().data).toMatchObject({
        id: account.id,
        channelAccessToken: `****${account.channelAccessToken.slice(-4)}`,
        channelSecret: `****${account.channelSecret.slice(-4)}`,
        loginChannelSecret: '****9876',
      });
    }
  });

  it('staff には秘密の項目そのものを返さない', async () => {
    const account = await createLineAccount();
    const res = await call('GET', `/api/line-accounts/${account.id}`, { bearer: member.apiKey });
    expect(res.json().data).not.toHaveProperty('channelAccessToken');
    expect(res.json().data).not.toHaveProperty('channelSecret');
  });

  it('無ければ 404、未認証は 401', async () => {
    const res = await call('GET', '/api/line-accounts/nope', { bearer: owner.apiKey });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'LINE account not found' });
    expect((await call('GET', '/api/line-accounts/nope')).status).toBe(401);
  });
});

describe('GET /api/line-accounts/:id/follower-insight', () => {
  it('指定日の統計を返す', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/insight/followers', { json: { status: 'ready', followers: 5, targetedReaches: 4, blocks: 1 } });
    const res = await call('GET', `/api/line-accounts/${account.id}/follower-insight?date=20261120`, { bearer: member.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ lineAccountId: account.id, date: '20261120', status: 'ready', followers: 5, targetedReaches: 4, blocks: 1 });
    expect(lineApi.last()!.path).toBe('/v2/bot/insight/followers?date=20261120');
  });

  it.each(['', '?date=2026-11-20', '?date=abc'])('date が不正（%s）なら 400', async (query) => {
    const account = await createLineAccount();
    const res = await call('GET', `/api/line-accounts/${account.id}/follower-insight${query}`, { bearer: member.apiKey });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'date query is required in yyyyMMdd format' });
  });

  it('アカウントが無ければ 404、LINE が失敗すれば 502、未認証は 401', async () => {
    expect((await call('GET', '/api/line-accounts/nope/follower-insight?date=20261120', { bearer: member.apiKey })).status).toBe(404);
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/insight/followers', { status: 500, json: {} });
    const res = await call('GET', `/api/line-accounts/${account.id}/follower-insight?date=20261120`, { bearer: member.apiKey });
    expect(res.status).toBe(502);
    expect(res.json()).toEqual({ success: false, error: 'Failed to fetch LINE follower insight' });
    expect((await call('GET', `/api/line-accounts/${account.id}/follower-insight?date=20261120`)).status).toBe(401);
  });
});

describe('既存フォロワーの取り込み', () => {
  const uid = (n: number) => `U${n.toString(16).padStart(32, 'a')}`;

  it('GET は未開始の状態を返す。アカウントが無ければ 404、未認証は 401', async () => {
    const account = await createLineAccount();
    const res = await call('GET', `/api/line-accounts/${account.id}/follower-import`, { bearer: member.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ version: 1, capability: 'unknown', phase: 'not_started', received: 0 });
    expect((await call('GET', '/api/line-accounts/nope/follower-import', { bearer: member.apiKey })).status).toBe(404);
    expect((await call('GET', `/api/line-accounts/${account.id}/follower-import`)).status).toBe(401);
  });

  it('detect は 403 なら unavailable、通れば available。staff は 403', async () => {
    const account = await createLineAccount();
    lineApi.once('GET', '/v2/bot/followers/ids', { status: 403, json: { message: 'forbidden' } });
    let res = await call('POST', `/api/line-accounts/${account.id}/follower-import/detect`, { bearer: admin.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ capability: 'unavailable', lastError: null });
    expect(res.json().data.eligibilityCheckedAt).toMatch(/\+09:00$/);

    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/start`, { bearer: admin.apiKey });
    expect(res.status).toBe(409);
    expect(res.json()).toEqual({ success: false, error: 'このアカウントでは既存友だち取得を利用できません' });

    lineApi.once('GET', '/v2/bot/followers/ids', { json: { userIds: [] } });
    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/detect`, { bearer: owner.apiKey });
    expect(res.json().data.capability).toBe('available');
    expect(lineApi.last()!.path).toBe('/v2/bot/followers/ids?limit=1');

    for (const step of ['detect', 'start', 'step']) {
      const denied = await call('POST', `/api/line-accounts/${account.id}/follower-import/${step}`, { bearer: member.apiKey });
      expect(denied.status).toBe(403);
      expect(denied.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    }
  });

  it('LINE が 5xx なら unknown のまま lastError を残す', async () => {
    const account = await createLineAccount();
    lineApi.once('GET', '/v2/bot/followers/ids', { status: 500, json: {} });
    const res = await call('POST', `/api/line-accounts/${account.id}/follower-import/detect`, { bearer: owner.apiKey });
    expect(res.json().data).toMatchObject({ capability: 'unknown', lastError: '利用可否を確認できませんでした' });
  });

  it('start → step で ID を取り込み、別アカウントの友だちは奪わず、プロフィールを埋めて完了する', async () => {
    const account = await createLineAccount();
    const other = await createLineAccount();
    const theirs = await createFriend({ lineUserId: uid(2), lineAccountId: other.id });
    const legacy = await createFriend({ lineUserId: uid(3), lineAccountId: null });
    const unfollowed = await createFriend({ lineUserId: uid(4), lineAccountId: account.id, isFollowing: 0 });

    lineApi.once('GET', '/v2/bot/followers/ids', { json: { userIds: [] } });
    await call('POST', `/api/line-accounts/${account.id}/follower-import/detect`, { bearer: owner.apiKey });
    let res = await call('POST', `/api/line-accounts/${account.id}/follower-import/start`, { bearer: owner.apiKey });
    expect(res.json().data).toMatchObject({ phase: 'importing_ids', capability: 'available' });

    lineApi.once('GET', '/v2/bot/followers/ids', { json: { userIds: [uid(1), uid(2), uid(3), uid(4), 'bad-id'], next: 'cursor-2' } });
    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/step`, { bearer: owner.apiKey });
    expect(res.json().data.busy).toBe(false);
    expect(res.json().data.state).toMatchObject({
      phase: 'importing_ids',
      cursor: 'cursor-2',
      received: 5,
      imported: 1,
      conflicts: 1,
      claimedUnassigned: 1,
      reactivated: 1,
      invalid: 1,
    });

    lineApi.once('GET', '/v2/bot/followers/ids', (req) => {
      expect(new URL(req.url).searchParams.get('start')).toBe('cursor-2');
      return { json: { userIds: [] } };
    });
    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/step`, { bearer: owner.apiKey });
    expect(res.json().data.state.phase).toBe('hydrating_profiles');

    lineApi.on('GET', /^\/v2\/bot\/profile\//, (req) => ({ json: { displayName: `name-${req.pathname.slice(-4)}` } }));
    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/step`, { bearer: owner.apiKey });
    expect(res.json().data.state).toMatchObject({ phase: 'completed', profilesProcessed: 1, profilesUpdated: 1 });

    const rows = await testDb().select().from(friends);
    const byUid = new Map(rows.map((r) => [r.lineUserId, r]));
    expect(byUid.get(uid(1))).toMatchObject({ lineAccountId: account.id, isFollowing: 1, displayName: `name-${uid(1).slice(-4)}` });
    expect(byUid.get(uid(2))!.lineAccountId).toBe(theirs.lineAccountId);
    expect(byUid.get(uid(3))!.lineAccountId).toBe(account.id);
    expect(byUid.get(uid(4))!.isFollowing).toBe(1);
    expect(legacy.id).toBe(byUid.get(uid(3))!.id);
    expect(unfollowed.id).toBe(byUid.get(uid(4))!.id);

    // 完了したら step は何もしない
    res = await call('POST', `/api/line-accounts/${account.id}/follower-import/step`, { bearer: owner.apiKey });
    expect(res.json().data).toMatchObject({ busy: false, state: { phase: 'completed' } });
  });

  it('ロック中の step は busy で進めない', async () => {
    const account = await createLineAccount();
    const locked = { version: 1, capability: 'available', phase: 'importing_ids', lockUntil: new Date(Date.now() + 30_000).toISOString() };
    await testDb()
      .insert(accountSettings)
      .values({ id: crypto.randomUUID(), lineAccountId: account.id, key: 'follower_import_v1', value: JSON.stringify(locked) });
    const res = await call('POST', `/api/line-accounts/${account.id}/follower-import/step`, { bearer: owner.apiKey });
    expect(res.json().data.busy).toBe(true);
    expect(lineApi.calls('GET', '/v2/bot/followers/ids')).toHaveLength(0);
  });
});

describe('POST /api/line-accounts', () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    channelId: '1234567890',
    name: '新しいアカウント',
    channelAccessToken: 'new-token-abcd',
    channelSecret: 'new-secret-wxyz',
    ...extra,
  });

  it('登録して 201、秘密を平文で返し、メインプールを作って入れる', async () => {
    await createLineAccount({ displayOrder: 4 });
    lineApi.on('GET', '/v2/bot/followers/ids', { json: { userIds: [] } });
    const res = await call('POST', '/api/line-accounts', {
      bearer: owner.apiKey,
      json: body({ liffId: '  2000000000-abc ', loginChannelId: '', ogSiteName: 'サイト' }),
    });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({
      channelId: '1234567890',
      isActive: true,
      displayOrder: 5,
      liffId: '2000000000-abc',
      loginChannelId: null,
      ogSiteName: 'サイト',
      channelAccessToken: 'new-token-abcd',
      channelSecret: 'new-secret-wxyz',
      loginChannelSecret: null,
    });
    expect(data.createdAt).toMatch(/\+09:00$/);

    const [pool] = await testDb().select().from(trafficPools).where(eq(trafficPools.slug, 'main'));
    expect(pool).toMatchObject({ name: 'メインプール', activeAccountId: data.id, isActive: 1 });
    const members = await testDb().select().from(poolAccounts).where(eq(poolAccounts.poolId, pool!.id));
    expect(members.map((m) => m.lineAccountId)).toEqual([data.id]);

    // 利用可否の確認は 1 件だけ読む
    const [state] = await testDb().select().from(accountSettings).where(eq(accountSettings.lineAccountId, data.id));
    expect(JSON.parse(state!.value).capability).toBe('available');
  });

  it('有効なメインプールがあれば足し、無効なメインプールは有効に戻して使う', async () => {
    const existing = await createLineAccount();
    const poolId = crypto.randomUUID();
    await testDb().insert(trafficPools).values({
      id: poolId, slug: 'main', name: 'メインプール', activeAccountId: existing.id, isActive: 0, createdAt: 'x', updatedAt: 'x',
    });
    const res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body() });
    expect(res.status).toBe(201);
    const pools = await testDb().select().from(trafficPools);
    expect(pools).toHaveLength(1);
    expect(pools[0]!.isActive).toBe(1);
    const members = await testDb().select().from(poolAccounts).where(eq(poolAccounts.poolId, poolId));
    expect(members.map((m) => m.lineAccountId)).toEqual([res.json().data.id]);
  });

  it('LINE の確認が失敗しても登録は成功する', async () => {
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 500, json: {} });
    const res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body() });
    expect(res.status).toBe(201);
  });

  it.each([
    ['channelId が無い', { channelId: undefined }],
    ['name が空', { name: '' }],
    ['トークンが文字列でない', { channelAccessToken: 123 }],
  ])('%s は 400', async (_label, extra) => {
    const res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body(extra) });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'channelId, name, channelAccessToken, and channelSecret are required' });
  });

  it('Login の ID だけは 400、重複する LIFF ID と channelId は 409', async () => {
    let res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body({ loginChannelId: '1655' }) });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('loginChannelSecret must be provided when loginChannelId is set');

    const other = await createLineAccount({ liffId: '1655-dup', channelId: '999' });
    res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body({ liffId: '1655-dup' }) });
    expect(res.status).toBe(409);
    expect(res.json().error).toBe("liffId '1655-dup' is already assigned to another account");

    res = await call('POST', '/api/line-accounts', { bearer: owner.apiKey, json: body({ channelId: other.channelId }) });
    expect(res.status).toBe(409);
    expect(res.json()).toEqual({ success: false, error: 'channelId already registered' });
  });

  it('admin は 403、未認証は 401', async () => {
    const res = await call('POST', '/api/line-accounts', { bearer: admin.apiKey, json: body() });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect((await call('POST', '/api/line-accounts', { json: body() })).status).toBe(401);
  });

  it('env の API_KEY（owner）でも登録できる', async () => {
    const res = await call('POST', '/api/line-accounts', { bearer: FAKE_ENV_KEY, json: body() });
    expect(res.status).toBe(201);
  });
});

describe('PATCH /api/line-accounts/order', () => {
  it('表示順をまとめて変え、data なしの成功を返す', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const res = await call('PATCH', '/api/line-accounts/order', {
      bearer: admin.apiKey,
      json: { ordered: [{ id: a.id, displayOrder: 9 }, { id: b.id, displayOrder: 3 }] },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect((await readAccount(a.id))!.displayOrder).toBe(9);
    expect((await readAccount(b.id))!.displayOrder).toBe(3);
  });

  it('形が違えば 400', async () => {
    let res = await call('PATCH', '/api/line-accounts/order', { bearer: admin.apiKey, json: { ordered: 'x' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'ordered: array required' });
    res = await call('PATCH', '/api/line-accounts/order', { bearer: admin.apiKey, json: { ordered: [{ id: 'a', displayOrder: '1' }] } });
    expect(res.json()).toEqual({ success: false, error: 'ordered[].id (string) and displayOrder (number) required' });
  });

  it('staff は 403、未認証は 401', async () => {
    expect((await call('PATCH', '/api/line-accounts/order', { bearer: member.apiKey, json: { ordered: [] } })).status).toBe(403);
    expect((await call('PATCH', '/api/line-accounts/order', { json: { ordered: [] } })).status).toBe(401);
  });
});

describe('PATCH /api/line-accounts/:id', () => {
  it('name と country・role を一緒に送っても全部保存する', async () => {
    const account = await createLineAccount();
    const res = await call('PATCH', `/api/line-accounts/${account.id}`, {
      bearer: admin.apiKey,
      json: { name: '改名', country: ' JP ', role: '', isActive: false, channelAccessToken: 'ignored' },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ name: '改名', country: 'JP', role: null, isActive: false });
    expect(res.json().data).not.toHaveProperty('channelAccessToken');
    const row = await readAccount(account.id);
    expect(row!.channelAccessToken).toBe(account.channelAccessToken);
  });

  it('Login の対が崩れる更新は 400、重複は 409', async () => {
    const account = await createLineAccount();
    let res = await call('PATCH', `/api/line-accounts/${account.id}`, { bearer: admin.apiKey, json: { loginChannelSecret: 's' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('loginChannelId must be provided when loginChannelSecret is set');
    await createLineAccount({ loginChannelId: '777', loginChannelSecret: 'x' });
    res = await call('PATCH', `/api/line-accounts/${account.id}`, {
      bearer: admin.apiKey,
      json: { loginChannelId: '777', loginChannelSecret: 'y' },
    });
    expect(res.status).toBe(409);
  });

  it('無ければ 404（name なしは not found、name ありは LINE account not found）', async () => {
    let res = await call('PATCH', '/api/line-accounts/nope', { bearer: admin.apiKey, json: { country: 'JP' } });
    expect(res.status).toBe(404);
    expect(res.json().error).toBe('not found');
    res = await call('PATCH', '/api/line-accounts/nope', { bearer: admin.apiKey, json: { name: 'x' } });
    expect(res.json().error).toBe('LINE account not found');
  });

  it('型の違う入力は 400、staff は 403、未認証は 401', async () => {
    const account = await createLineAccount();
    const res = await call('PATCH', `/api/line-accounts/${account.id}`, { bearer: admin.apiKey, json: { isActive: 'yes' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'isActive must be a boolean' });
    expect((await call('PATCH', `/api/line-accounts/${account.id}`, { bearer: member.apiKey, json: {} })).status).toBe(403);
    expect((await call('PATCH', `/api/line-accounts/${account.id}`, { json: {} })).status).toBe(401);
  });
});

describe('PUT /api/line-accounts/:id', () => {
  it('トークンを差し替え、伏せた秘密を返す。channelId は変えない', async () => {
    const account = await createLineAccount();
    const res = await call('PUT', `/api/line-accounts/${account.id}`, {
      bearer: owner.apiKey,
      json: { channelAccessToken: 'rotated-token-1111', channelId: 'changed', country: 'TW' },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ channelAccessToken: '****1111', channelId: account.channelId, country: 'TW' });
    const row = await readAccount(account.id);
    expect(row).toMatchObject({ channelAccessToken: 'rotated-token-1111', channelId: account.channelId });
  });

  it('空の本文は今の値を伏せて返す。無ければ 404', async () => {
    const account = await createLineAccount();
    const res = await call('PUT', `/api/line-accounts/${account.id}`, { bearer: owner.apiKey, json: {} });
    expect(res.json().data.channelSecret).toBe(`****${account.channelSecret.slice(-4)}`);
    const missing = await call('PUT', '/api/line-accounts/nope', { bearer: owner.apiKey, json: {} });
    expect(missing.status).toBe(404);
    expect(missing.json().error).toBe('LINE account not found');
  });

  it('空のトークンは 400、admin は 403、未認証は 401', async () => {
    const account = await createLineAccount();
    const res = await call('PUT', `/api/line-accounts/${account.id}`, { bearer: owner.apiKey, json: { channelAccessToken: '' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('channelAccessToken must be a non-empty string');
    expect((await call('PUT', `/api/line-accounts/${account.id}`, { bearer: admin.apiKey, json: {} })).status).toBe(403);
    expect((await call('PUT', `/api/line-accounts/${account.id}`, { json: {} })).status).toBe(401);
  });
});

describe('DELETE /api/line-accounts/:id', () => {
  it('消して data: null。設定も消し、プールの稼働中アカウントは同じプールの別のアカウントへ付け替える', async () => {
    const keep = await createLineAccount();
    const gone = await createLineAccount();
    const poolId = crypto.randomUUID();
    await testDb().insert(trafficPools).values({ id: poolId, slug: 'main', name: 'm', activeAccountId: gone.id, createdAt: 'x', updatedAt: 'x' });
    await testDb().insert(poolAccounts).values([
      { id: crypto.randomUUID(), poolId, lineAccountId: gone.id },
      { id: crypto.randomUUID(), poolId, lineAccountId: keep.id },
    ]);
    await testDb().insert(accountSettings).values({ id: crypto.randomUUID(), lineAccountId: gone.id, key: 'k', value: '1' });

    const res = await call('DELETE', `/api/line-accounts/${gone.id}`, { bearer: owner.apiKey });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await readAccount(gone.id)).toBeUndefined();
    const [pool] = await testDb().select().from(trafficPools);
    expect(pool!.activeAccountId).toBe(keep.id);
    expect(await testDb().select().from(accountSettings).where(eq(accountSettings.lineAccountId, gone.id))).toEqual([]);
  });

  it('存在しなくても成功する', async () => {
    const res = await call('DELETE', '/api/line-accounts/nope', { bearer: owner.apiKey });
    expect(res.json()).toEqual({ success: true, data: null });
  });

  it('友だちや付け替え先の無いプールが参照していれば 409 で消さない', async () => {
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id });
    await testDb().insert(trafficPools).values({ id: crypto.randomUUID(), slug: 'solo', name: 's', activeAccountId: account.id, createdAt: 'x', updatedAt: 'x' });
    const res = await call('DELETE', `/api/line-accounts/${account.id}`, { bearer: owner.apiKey });
    expect(res.status).toBe(409);
    expect(res.json().error).toContain('friends 1件');
    expect(res.json().error).toContain('traffic_pools 1件');
    expect(await readAccount(account.id)).toBeDefined();
  });

  it('admin は 403、未認証は 401', async () => {
    const account = await createLineAccount();
    expect((await call('DELETE', `/api/line-accounts/${account.id}`, { bearer: admin.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/line-accounts/${account.id}`)).status).toBe(401);
  });
});
