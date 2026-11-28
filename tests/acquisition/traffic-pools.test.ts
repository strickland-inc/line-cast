import { poolAccounts, trafficPools } from '@schema';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { getRandomPoolAccount } from '../../src/server/acquisition';
import { call, createLineAccount, createStaff, testDb } from '../helpers';
import type { LineAccountRow, StaffRow } from '../helpers/factories';

let admin: StaffRow;
let member: StaffRow;
let account: LineAccountRow;

beforeEach(async () => {
  admin = await createStaff({ role: 'admin' });
  member = await createStaff({ role: 'staff' });
  account = await createLineAccount({ name: 'Main', liffId: '111-aaa' });
});

async function createPool(slug = 'campaign') {
  const res = await call('POST', '/api/traffic-pools', { bearer: admin.apiKey, json: { slug, name: 'Campaign', activeAccountId: account.id } });
  return res.json().data as { id: string };
}

describe('POST・GET /api/traffic-pools', () => {
  it('admin が作ると振り分け先も pool_accounts に入る。一覧は staff も読める', async () => {
    const res = await call('POST', '/api/traffic-pools', { bearer: admin.apiKey, json: { slug: 'c1', name: 'C1', activeAccountId: account.id } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ slug: 'c1', activeAccountId: account.id, accountName: 'Main', liffId: '111-aaa', isActive: true });
    expect(await testDb().select().from(poolAccounts)).toHaveLength(1);
    const list = await call('GET', '/api/traffic-pools', { bearer: member.apiKey });
    expect(list.json().data).toHaveLength(1);
  });

  it('staff の作成は 403、未認証は 401', async () => {
    const res = await call('POST', '/api/traffic-pools', { bearer: member.apiKey, json: { slug: 'x', name: 'x', activeAccountId: account.id } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect((await call('GET', '/api/traffic-pools')).status).toBe(401);
  });

  it('必須の欠けと無いアカウントは 400、同じ slug は 409', async () => {
    const missing = await call('POST', '/api/traffic-pools', { bearer: admin.apiKey, json: { slug: 'x' } });
    expect(missing.json()).toEqual({ success: false, error: 'slug, name, and activeAccountId are required' });
    const noAccount = await call('POST', '/api/traffic-pools', { bearer: admin.apiKey, json: { slug: 'x', name: 'x', activeAccountId: 'none' } });
    expect(noAccount.status).toBe(400);
    await createPool('dup');
    const dup = await call('POST', '/api/traffic-pools', { bearer: admin.apiKey, json: { slug: 'dup', name: 'x', activeAccountId: account.id } });
    expect(dup.status).toBe(409);
  });
});

describe('PUT・DELETE /api/traffic-pools/:id', () => {
  it('振り分け先を切り替える', async () => {
    const pool = await createPool();
    const other = await createLineAccount({ name: 'Sub' });
    const res = await call('PUT', `/api/traffic-pools/${pool.id}`, { bearer: admin.apiKey, json: { activeAccountId: other.id, isActive: false } });
    expect(res.json().data).toMatchObject({ activeAccountId: other.id, accountName: 'Sub', isActive: false });
  });

  it('無い id は 404、型の誤りは 400、staff は 403', async () => {
    expect((await call('PUT', '/api/traffic-pools/none', { bearer: admin.apiKey, json: { name: 'x' } })).json()).toEqual({
      success: false,
      error: 'Traffic pool not found',
    });
    const pool = await createPool();
    expect((await call('PUT', `/api/traffic-pools/${pool.id}`, { bearer: admin.apiKey, json: { isActive: 1 } })).status).toBe(400);
    expect((await call('PUT', `/api/traffic-pools/${pool.id}`, { bearer: member.apiKey, json: { name: 'x' } })).status).toBe(403);
  });

  it('main は消せない。他は消せる', async () => {
    const main = await createPool('main');
    const res = await call('DELETE', `/api/traffic-pools/${main.id}`, { bearer: admin.apiKey });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'main pool cannot be deleted' });
    const pool = await createPool('other');
    expect((await call('DELETE', `/api/traffic-pools/${pool.id}`, { bearer: admin.apiKey })).json()).toEqual({ success: true, data: null });
    expect((await call('DELETE', `/api/traffic-pools/${pool.id}`, { bearer: admin.apiKey })).status).toBe(404);
  });
});

describe('/api/traffic-pools/:id/accounts', () => {
  it('足すと snake_case の生の行、同じアカウントは 409、一覧は秘密を含まない', async () => {
    const pool = await createPool();
    const sub = await createLineAccount({ name: 'Sub' });
    const res = await call('POST', `/api/traffic-pools/${pool.id}/accounts`, { bearer: admin.apiKey, json: { lineAccountId: sub.id } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ pool_id: pool.id, line_account_id: sub.id, is_active: 1 });
    const dup = await call('POST', `/api/traffic-pools/${pool.id}/accounts`, { bearer: admin.apiKey, json: { lineAccountId: sub.id } });
    expect(dup.status).toBe(409);
    expect(dup.json()).toEqual({ success: false, error: 'Account already in this pool' });
    const list = await call('GET', `/api/traffic-pools/${pool.id}/accounts`, { bearer: member.apiKey });
    expect(list.json().data).toHaveLength(2);
    expect(list.json().data[1]).toMatchObject({ lineAccountId: sub.id, accountName: 'Sub', isActive: true });
    expect(list.text).not.toContain('test-account-token');
  });

  it('lineAccountId が無ければ 400、staff は 403、未認証は 401', async () => {
    const pool = await createPool();
    expect((await call('POST', `/api/traffic-pools/${pool.id}/accounts`, { bearer: admin.apiKey, json: {} })).json()).toEqual({
      success: false,
      error: 'lineAccountId is required',
    });
    expect((await call('POST', `/api/traffic-pools/${pool.id}/accounts`, { bearer: member.apiKey, json: { lineAccountId: account.id } })).status).toBe(403);
    expect((await call('GET', `/api/traffic-pools/${pool.id}/accounts`)).status).toBe(401);
  });

  it('PUT・DELETE はそのプールの行だけ扱う（別のプールの行は 404）', async () => {
    const pool = await createPool('p1');
    const other = await createPool('p2');
    const [row] = await testDb().select().from(poolAccounts);
    const wrong = await call('PUT', `/api/traffic-pools/${other.id}/accounts/${row!.id}`, { bearer: admin.apiKey, json: { isActive: false } });
    expect(wrong.status).toBe(404);
    const put = await call('PUT', `/api/traffic-pools/${pool.id}/accounts/${row!.id}`, { bearer: admin.apiKey, json: { isActive: false } });
    expect(put.json().data).toMatchObject({ id: row!.id, is_active: 0 });
    expect(await getRandomPoolAccount(pool.id)).toBeNull();
    expect((await call('PUT', `/api/traffic-pools/${pool.id}/accounts/${row!.id}`, { bearer: admin.apiKey, json: {} })).status).toBe(400);
    expect((await call('DELETE', `/api/traffic-pools/${other.id}/accounts/${row!.id}`, { bearer: admin.apiKey })).status).toBe(404);
    const del = await call('DELETE', `/api/traffic-pools/${pool.id}/accounts/${row!.id}`, { bearer: admin.apiKey });
    expect(del.json()).toEqual({ success: true });
  });
});

describe('GET /pool/:slug', () => {
  it('/auth/line?pool= へ回し、pool と account の query は捨てる', async () => {
    await createPool('summer');
    const res = await call('GET', '/pool/summer?ref=ig&account=999&pool=evil&utm_source=x');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://linecast.test/auth/line');
    expect([...location.searchParams]).toEqual([
      ['pool', 'summer'],
      ['ref', 'ig'],
      ['utm_source', 'x'],
    ]);
  });

  it('無いか無効なプールは 404', async () => {
    const now = '2026-01-01';
    await testDb().insert(trafficPools).values({ id: 'off', slug: 'off', name: 'off', activeAccountId: account.id, isActive: 0, createdAt: now, updatedAt: now });
    const res = await call('GET', '/pool/off');
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Pool not found' });
  });
});
