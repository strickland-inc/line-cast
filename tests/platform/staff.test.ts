import { staffMembers } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const OWNER_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };
const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

describe('GET /api/staff/me', () => {
  it('スタッフ自身の id・name・role・email を返す', async () => {
    const staff = await createStaff({ role: 'staff', email: 'me@example.test' });
    const res = await call('GET', '/api/staff/me', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { id: staff.id, name: staff.name, role: 'staff', email: 'me@example.test' } });
  });

  it('env の API キーは env-owner（email は null）', async () => {
    const res = await call('GET', '/api/staff/me', { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: { id: 'env-owner', name: 'Owner', role: 'owner', email: null } });
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/staff/me');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('GET /api/staff と GET /api/staff/:id', () => {
  it('owner には一覧を作成順で返し、API キーを伏せる', async () => {
    const owner = await createStaff({ role: 'owner', createdAt: '2026-01-01T00:00:00.000' });
    const other = await createStaff({ role: 'staff', createdAt: '2026-01-02T00:00:00.000' });
    const res = await call('GET', '/api/staff', { bearer: owner.apiKey });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.map((s: { id: string }) => s.id)).toEqual([owner.id, other.id]);
    expect(data[1]).toEqual({
      id: other.id,
      name: other.name,
      email: other.email,
      role: 'staff',
      apiKey: `lh_****${other.apiKey.slice(-4)}`,
      isActive: true,
      createdAt: other.createdAt,
      updatedAt: other.updatedAt,
    });
  });

  it('1件も伏せて返す。無ければ 404', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await call('GET', `/api/staff/${owner.id}`, { bearer: owner.apiKey });
    expect(res.json().data.apiKey).toBe(`lh_****${owner.apiKey.slice(-4)}`);
    const missing = await call('GET', '/api/staff/nope', { bearer: owner.apiKey });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Staff member not found' });
  });

  it.each(['admin', 'staff'] as const)('%s は 403', async (role) => {
    const staff = await createStaff({ role });
    expect((await call('GET', '/api/staff', { bearer: staff.apiKey })).json()).toEqual(OWNER_ONLY);
    const one = await call('GET', `/api/staff/${staff.id}`, { bearer: staff.apiKey });
    expect(one.status).toBe(403);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/staff')).status).toBe(401);
    expect((await call('GET', '/api/staff/x')).status).toBe(401);
  });
});

describe('POST /api/staff', () => {
  it('201 で作り、API キーを伏せずに返す（lh_ + 32 桁の16進）', async () => {
    const res = await call('POST', '/api/staff', { bearer: FAKE_ENV_KEY, json: { name: '山田', email: 'y@example.test', role: 'admin' } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ name: '山田', email: 'y@example.test', role: 'admin', isActive: true });
    expect(data.apiKey).toMatch(/^lh_[0-9a-f]{32}$/);
    const [row] = await testDb().select().from(staffMembers).where(eq(staffMembers.id, data.id));
    expect(row!.apiKey).toBe(data.apiKey);
    expect(row!.createdAt).toMatch(/\+09:00$/);
  });

  it('作ったキーでそのまま認証できる', async () => {
    const created = (await call('POST', '/api/staff', { bearer: FAKE_ENV_KEY, json: { name: 'A', role: 'staff' } })).json().data;
    const me = await call('GET', '/api/staff/me', { bearer: created.apiKey });
    expect(me.json().data.id).toBe(created.id);
  });

  it.each([
    [{ role: 'staff' }, 'name is required'],
    [{ name: '', role: 'staff' }, 'name is required'],
    [{ name: 'A' }, 'role must be owner, admin, or staff'],
    [{ name: 'A', role: 'boss' }, 'role must be owner, admin, or staff'],
  ])('入力の誤り %j は 400', async (json, error) => {
    const res = await call('POST', '/api/staff', { bearer: FAKE_ENV_KEY, json });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error });
  });

  it('admin は 403、未認証は 401', async () => {
    const admin = await createStaff({ role: 'admin' });
    expect((await call('POST', '/api/staff', { bearer: admin.apiKey, json: { name: 'A', role: 'staff' } })).json()).toEqual(OWNER_ONLY);
    expect((await call('POST', '/api/staff', { json: { name: 'A', role: 'staff' } })).status).toBe(401);
  });

  it('cookie のセッションでは CSRF が要る', async () => {
    const owner = await createStaff({ role: 'owner' });
    const ok = await call('POST', '/api/staff', { ...cookieSession(owner.apiKey), json: { name: 'A', role: 'staff' } });
    expect(ok.status).toBe(201);
    const ng = await call('POST', '/api/staff', { cookies: { lh_admin_session: owner.apiKey }, json: { name: 'A', role: 'staff' } });
    expect(ng.status).toBe(403);
    expect(ng.json()).toEqual({ success: false, error: 'CSRF token mismatch' });
  });
});

describe('PATCH /api/staff/:id', () => {
  it('項目を部分更新し、伏せた形で返す', async () => {
    const target = await createStaff({ role: 'staff' });
    const res = await call('PATCH', `/api/staff/${target.id}`, {
      bearer: FAKE_ENV_KEY,
      json: { name: '新しい名前', email: null, role: 'admin', isActive: false },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ id: target.id, name: '新しい名前', email: null, role: 'admin', isActive: false });
    expect(res.json().data.apiKey).toBe(`lh_****${target.apiKey.slice(-4)}`);
  });

  it('最後の有効な owner は降格も無効化もできない', async () => {
    const owner = await createStaff({ role: 'owner' });
    for (const json of [{ role: 'admin' }, { isActive: false }]) {
      const res = await call('PATCH', `/api/staff/${owner.id}`, { bearer: FAKE_ENV_KEY, json });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error: 'オーナーは最低1人必要です' });
    }
    await createStaff({ role: 'owner' });
    expect((await call('PATCH', `/api/staff/${owner.id}`, { bearer: FAKE_ENV_KEY, json: { role: 'admin' } })).status).toBe(200);
  });

  it('role の誤りは 400、無い id は 404、admin は 403、未認証は 401', async () => {
    const target = await createStaff();
    const bad = await call('PATCH', `/api/staff/${target.id}`, { bearer: FAKE_ENV_KEY, json: { role: 'x' } });
    expect(bad.json()).toEqual({ success: false, error: 'role must be owner, admin, or staff' });
    expect((await call('PATCH', '/api/staff/nope', { bearer: FAKE_ENV_KEY, json: { name: 'a' } })).status).toBe(404);
    const admin = await createStaff({ role: 'admin' });
    expect((await call('PATCH', `/api/staff/${target.id}`, { bearer: admin.apiKey, json: { name: 'a' } })).status).toBe(403);
    expect((await call('PATCH', `/api/staff/${target.id}`, { json: { name: 'a' } })).status).toBe(401);
  });
});

describe('DELETE /api/staff/:id', () => {
  it('物理削除して data:null', async () => {
    const target = await createStaff();
    const res = await call('DELETE', `/api/staff/${target.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(staffMembers).where(eq(staffMembers.id, target.id))).toEqual([]);
  });

  it('自分自身と最後の owner は消せない', async () => {
    const owner = await createStaff({ role: 'owner' });
    const self = await call('DELETE', `/api/staff/${owner.id}`, { bearer: owner.apiKey });
    expect(self.json()).toEqual({ success: false, error: '自分自身は削除できません' });
    const last = await call('DELETE', `/api/staff/${owner.id}`, { bearer: FAKE_ENV_KEY });
    expect(last.status).toBe(400);
    expect(last.json()).toEqual({ success: false, error: 'オーナーは最低1人必要です' });
  });

  it('無い id は 404、staff は 403、未認証は 401', async () => {
    expect((await call('DELETE', '/api/staff/nope', { bearer: FAKE_ENV_KEY })).status).toBe(404);
    const staff = await createStaff();
    expect((await call('DELETE', `/api/staff/${staff.id}`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/staff/${staff.id}`)).status).toBe(401);
  });
});

describe('POST /api/staff/:id/regenerate-key', () => {
  it('新しいキーを返し、古いキーは使えなくなる', async () => {
    const target = await createStaff();
    const res = await call('POST', `/api/staff/${target.id}/regenerate-key`, { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    const { apiKey } = res.json().data;
    expect(apiKey).toMatch(/^lh_[0-9a-f]{32}$/);
    expect((await call('GET', '/api/staff/me', { bearer: target.apiKey })).status).toBe(401);
    expect((await call('GET', '/api/staff/me', { bearer: apiKey })).status).toBe(200);
  });

  it('無い id は 404、admin は 403、未認証は 401', async () => {
    const res = await call('POST', '/api/staff/nope/regenerate-key', { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: false, error: 'Staff member not found' });
    const admin = await createStaff({ role: 'admin' });
    expect((await call('POST', `/api/staff/${admin.id}/regenerate-key`, { bearer: admin.apiKey })).status).toBe(403);
    expect((await call('POST', `/api/staff/${admin.id}/regenerate-key`)).status).toBe(401);
  });
});
