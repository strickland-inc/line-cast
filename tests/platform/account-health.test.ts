import { accountHealthLogs, accountMigrations, friends, notifications } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { createJobContext } from '../../src/server/jobs/context';
import { MIGRATION_PROFILE_CHECK_LIMIT, checkAccountHealth } from '../../src/server/platform/health';
import { clearPlanQuotaCache } from '../../src/server/platform/quota-alert';
import { call, cookieSession, createFriend, createLineAccount, createStaff, lineApi, testDb } from '../helpers';

const silent = { info: () => {}, warn: () => {}, error: () => {} };

async function addLog(lineAccountId: string, riskLevel: 'normal' | 'warning' | 'danger', createdAt: string, errorCode: number | null = null) {
  await testDb().insert(accountHealthLogs).values({ id: crypto.randomUUID(), lineAccountId, riskLevel, errorCode, errorCount: errorCode ? 1 : 0, checkPeriod: createdAt, createdAt });
}

describe('GET /api/accounts/:id/health', () => {
  it('新しい順のログと、最新の危険度を返す', async () => {
    const staff = await createStaff();
    await addLog('acc-1', 'normal', '2026-11-01T00:00:00.000+09:00');
    await addLog('acc-1', 'danger', '2026-11-02T00:00:00.000+09:00', 403);
    await addLog('acc-2', 'warning', '2026-11-03T00:00:00.000+09:00');
    const res = await call('GET', '/api/accounts/acc-1/health', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.lineAccountId).toBe('acc-1');
    expect(data.riskLevel).toBe('danger');
    expect(data.logs).toHaveLength(2);
    expect(data.logs[0]).toEqual({ id: expect.any(String), errorCode: 403, errorCount: 1, checkPeriod: '2026-11-02T00:00:00.000+09:00', riskLevel: 'danger', createdAt: '2026-11-02T00:00:00.000+09:00' });
  });

  it('記録が無ければ normal', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/accounts/none/health', { bearer: staff.apiKey });
    expect(res.json()).toEqual({ success: true, data: { lineAccountId: 'none', riskLevel: 'normal', logs: [] } });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/accounts/x/health')).status).toBe(401);
  });
});

describe('移行', () => {
  async function setup() {
    const from = await createLineAccount({ name: '旧' });
    const to = await createLineAccount({ name: '新' });
    const moved = await createFriend({ lineAccountId: from.id });
    const stays = await createFriend({ lineAccountId: from.id });
    await createFriend({ lineAccountId: from.id, isFollowing: 0 });
    await createFriend({ lineAccountId: to.id });
    const admin = await createStaff({ role: 'admin' });
    return { from, to, moved, stays, admin };
  }

  it('POST /api/accounts/:id/migrate は移行先も友だち追加している人だけを付け替え、completed にする', async () => {
    const { from, to, moved, stays, admin } = await setup();
    lineApi.on('GET', '/v2/bot/followers/ids', { json: { userIds: [moved.lineUserId, 'Uother'] } });

    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json: { toAccountId: to.id } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ fromAccountId: from.id, toAccountId: to.id, status: 'completed', migratedCount: 1, totalCount: 2, completedAt: expect.any(String) });
    expect(lineApi.last()!.headers.authorization).toBe(`Bearer ${to.channelAccessToken}`);

    const [m] = await testDb().select().from(friends).where(eq(friends.id, moved.id));
    const [s] = await testDb().select().from(friends).where(eq(friends.id, stays.id));
    expect(m!.lineAccountId).toBe(to.id);
    expect(s!.lineAccountId).toBe(from.id);

    const list = await call('GET', '/api/accounts/migrations', { bearer: admin.apiKey });
    expect(list.json().data).toEqual([data]);
    const one = await call('GET', `/api/accounts/migrations/${data.id}`, { bearer: admin.apiKey });
    expect(one.json()).toEqual({ success: true, data });
  });

  it('followers/ids が使えないアカウントは、プロフィールで 1 人ずつ確かめる', async () => {
    const { from, to, moved, admin } = await setup();
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 403, json: { message: 'Access to this API is not available for your account' } });
    lineApi.on('GET', /^\/v2\/bot\/profile\//, (req) =>
      req.pathname.endsWith(moved.lineUserId) ? { json: { userId: moved.lineUserId, displayName: 'x' } } : { status: 404, json: { message: 'Not found' } },
    );
    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { ...cookieSession(admin.apiKey), json: { toAccountId: to.id } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ status: 'completed', migratedCount: 1, totalCount: 2 });
  });

  it('LINE の確認が失敗したら誰も動かさず failed', async () => {
    const { from, to, moved, admin } = await setup();
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 500, json: { message: 'error' } });
    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json: { toAccountId: to.id } });
    expect(res.json().data).toMatchObject({ status: 'failed', migratedCount: 0, totalCount: 2 });
    const [m] = await testDb().select().from(friends).where(eq(friends.id, moved.id));
    expect(m!.lineAccountId).toBe(from.id);
  });

  it('followers/ids が使えず、確かめる人数が上限を超えたら、プロフィールを引かずに failed', async () => {
    const from = await createLineAccount();
    const to = await createLineAccount();
    const admin = await createStaff({ role: 'admin' });
    const rows = Array.from({ length: MIGRATION_PROFILE_CHECK_LIMIT + 1 }, (_, i) => ({
      id: crypto.randomUUID(),
      lineUserId: `U${(i + 1000).toString(16).padStart(32, '0')}`,
      lineAccountId: from.id,
    }));
    for (let i = 0; i < rows.length; i += 20) await testDb().insert(friends).values(rows.slice(i, i + 20));
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 403, json: { message: 'not available' } });
    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json: { toAccountId: to.id } });
    expect(res.json().data).toMatchObject({ status: 'failed', migratedCount: 0, totalCount: MIGRATION_PROFILE_CHECK_LIMIT + 1 });
    expect(lineApi.calls('GET', /^\/v2\/bot\/profile\//)).toHaveLength(0);
  });

  it('staff の役割は 403', async () => {
    const { from, to } = await setup();
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: staff.apiKey, json: { toAccountId: to.id } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect(await testDb().select().from(accountMigrations)).toHaveLength(0);
  });

  it('未認証は 401', async () => {
    expect((await call('POST', '/api/accounts/x/migrate', { json: { toAccountId: 'y' } })).status).toBe(401);
  });

  it.each([
    ['toAccountId が無い', {}, 400, 'toAccountId is required'],
    ['空の toAccountId', { toAccountId: '' }, 400, 'toAccountId is required'],
  ])('%s は 400', async (_label, json, status, error) => {
    const { from, admin } = await setup();
    const res = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json });
    expect(res.status).toBe(status);
    expect(res.json()).toEqual({ success: false, error });
  });

  it('同じアカウント、無効な移行先は 400、知らない移行元は 404', async () => {
    const { from, admin } = await setup();
    const inactive = await createLineAccount({ isActive: 0 });
    const same = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json: { toAccountId: from.id } });
    expect(same.status).toBe(400);
    const off = await call('POST', `/api/accounts/${from.id}/migrate`, { bearer: admin.apiKey, json: { toAccountId: inactive.id } });
    expect(off.json()).toEqual({ success: false, error: 'toAccountId must be an active LINE account' });
    const missing = await call('POST', '/api/accounts/nope/migrate', { bearer: admin.apiKey, json: { toAccountId: from.id } });
    expect(missing.status).toBe(404);
  });

  it('GET /api/accounts/migrations/:migrationId が無ければ 404', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/accounts/migrations/nope', { bearer: staff.apiKey });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Migration not found' });
  });

  it('GET /api/accounts/migrations は未認証で 401', async () => {
    expect((await call('GET', '/api/accounts/migrations')).status).toBe(401);
  });
});

describe('checkAccountHealth', () => {
  const at = (iso: string) => createJobContext({ now: new Date(iso), logger: silent });

  it('bot/info の 403 は danger、429 は warning。状態が同じなら書かない', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/info', { status: 403, json: { message: 'forbidden' } });
    await checkAccountHealth(await at('2026-11-26T03:05:00Z'));
    await checkAccountHealth(await at('2026-11-26T03:10:00Z'));
    let logs = await testDb().select().from(accountHealthLogs).where(eq(accountHealthLogs.lineAccountId, account.id));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ riskLevel: 'danger', errorCode: 403, errorCount: 1 });

    lineApi.on('GET', '/v2/bot/info', { status: 429, json: { message: 'rate' } });
    await checkAccountHealth(await at('2026-11-26T03:15:00Z'));
    logs = await testDb().select().from(accountHealthLogs);
    expect(logs.map((l) => l.riskLevel).sort()).toEqual(['danger', 'warning']);
  });

  it('毎時ちょうどは LINE プランの残量も見て、足りなければ warning と通知', async () => {
    clearPlanQuotaCache();
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id });
    await createFriend({ lineAccountId: account.id });
    lineApi.on('GET', '/v2/bot/message/quota', { json: { type: 'limited', value: 10 } });
    lineApi.on('GET', '/v2/bot/message/quota/consumption', { json: { totalUsage: 9 } });

    await checkAccountHealth(await at('2026-11-26T03:05:00Z'));
    expect(lineApi.calls('GET', '/v2/bot/message/quota')).toHaveLength(0);
    // 初回は記録が無いので normal を書く
    expect((await testDb().select().from(accountHealthLogs)).map((l) => l.riskLevel)).toEqual(['normal']);

    await checkAccountHealth(await at('2026-11-26T04:00:00Z'));
    const logs = await testDb().select().from(accountHealthLogs);
    expect(logs.map((l) => l.riskLevel).sort()).toEqual(['normal', 'warning']);
    expect(logs.find((l) => l.riskLevel === 'warning')).toMatchObject({ errorCode: null });
    const [note] = await testDb().select().from(notifications);
    expect(JSON.parse(note!.metadata!)).toMatchObject({ source: 'health-check', remaining: 1, audience: 2 });

    // 残量を見ない起動では、残量由来の warning を normal で上書きしない
    await checkAccountHealth(await at('2026-11-26T04:05:00Z'));
    expect(await testDb().select().from(accountHealthLogs)).toHaveLength(2);
  });

  it('無効なアカウントは見ない。1 つの失敗で他を止めない', async () => {
    await createLineAccount({ isActive: 0 });
    const ok = await createLineAccount();
    lineApi.on('GET', '/v2/bot/info', () => {
      throw new Error('network');
    });
    await checkAccountHealth(await at('2026-11-26T03:05:00Z'));
    const logs = await testDb().select().from(accountHealthLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ lineAccountId: ok.id, errorCode: 0, riskLevel: 'normal' });
  });
});
