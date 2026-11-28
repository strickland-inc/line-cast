import { entryRoutes, refTracking } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createStaff, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';

let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
});

async function create(json: Record<string, unknown>) {
  return call('POST', '/api/entry-routes', { bearer: member.apiKey, json });
}

describe('POST /api/entry-routes', () => {
  it('作り、既定は有効で friend_add のシナリオも走らせる。登録前の ref_tracking に id を埋める', async () => {
    await testDb().insert(refTracking).values({ id: 'rt1', refCode: 'ig', createdAt: '2026-01-01' });
    const res = await create({ refCode: 'ig', name: 'Instagram' });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ refCode: 'ig', name: 'Instagram', isActive: true, runAccountFriendAddScenarios: true, poolId: null });
    const [row] = await testDb().select().from(refTracking).where(eq(refTracking.id, 'rt1'));
    expect(row!.entryRouteId).toBe(data.id);
  });

  it('必須の欠けと予約済みの ref は 400、同じ ref は 409', async () => {
    expect((await create({ name: 'x' })).json()).toEqual({ success: false, error: 'refCode and name are required' });
    const reserved = await create({ refCode: 'Dashboard', name: 'x' });
    expect(reserved.status).toBe(400);
    expect(reserved.json().error).toContain('予約済み');
    await create({ refCode: 'dup', name: 'a' });
    const dup = await create({ refCode: 'dup', name: 'b' });
    expect(dup.status).toBe(409);
  });

  it('未認証は 401', async () => {
    expect((await call('POST', '/api/entry-routes', { json: { refCode: 'a', name: 'b' } })).status).toBe(401);
  });
});

describe('GET・PATCH・DELETE /api/entry-routes/:id', () => {
  it('一覧・1件・更新・削除', async () => {
    const id = (await create({ refCode: 'tw', name: 'X' })).json().data.id;
    expect((await call('GET', '/api/entry-routes', { bearer: member.apiKey })).json().data).toHaveLength(1);
    expect((await call('GET', `/api/entry-routes/${id}`, { bearer: member.apiKey })).json().data.refCode).toBe('tw');
    const patched = await call('PATCH', `/api/entry-routes/${id}`, { bearer: member.apiKey, json: { isActive: false, runAccountFriendAddScenarios: false } });
    expect(patched.json().data).toMatchObject({ isActive: false, runAccountFriendAddScenarios: false });
    const del = await call('DELETE', `/api/entry-routes/${id}`, { bearer: member.apiKey });
    expect(del.json()).toEqual({ success: true });
    expect(await testDb().select().from(entryRoutes)).toHaveLength(0);
    // 無い id の削除も 200
    expect((await call('DELETE', `/api/entry-routes/${id}`, { bearer: member.apiKey })).status).toBe(200);
  });

  it('無い id は 404、予約済みの ref への変更と型の誤りは 400', async () => {
    expect((await call('GET', '/api/entry-routes/none', { bearer: member.apiKey })).status).toBe(404);
    expect((await call('PATCH', '/api/entry-routes/none', { bearer: member.apiKey, json: { name: 'x' } })).status).toBe(404);
    const id = (await create({ refCode: 'a1', name: 'a' })).json().data.id;
    expect((await call('PATCH', `/api/entry-routes/${id}`, { bearer: member.apiKey, json: { refCode: 'dashboard' } })).status).toBe(400);
    expect((await call('PATCH', `/api/entry-routes/${id}`, { bearer: member.apiKey, json: { isActive: 'yes' } })).status).toBe(400);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/entry-routes')).status).toBe(401);
  });
});

describe('GET /api/entry-routes/:id/funnel', () => {
  it('snake_case の数を返す', async () => {
    const id = (await create({ refCode: 'fb', name: 'FB' })).json().data.id;
    const friend = await createFriend({ refCode: 'fb' });
    await testDb().insert(refTracking).values([
      { id: crypto.randomUUID(), refCode: 'fb', friendId: friend.id, entryRouteId: id, createdAt: 'x' },
      { id: crypto.randomUUID(), refCode: 'fb', friendId: friend.id, entryRouteId: id, createdAt: 'y' },
    ]);
    const res = await call('GET', `/api/entry-routes/${id}/funnel`, { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: { click_count: 2, friend_add_count: 1, form_submission_count: 0, cv_count: 0 } });
  });

  it('無い id は 404、未認証は 401', async () => {
    expect((await call('GET', '/api/entry-routes/none/funnel', { bearer: member.apiKey })).status).toBe(404);
    expect((await call('GET', '/api/entry-routes/none/funnel')).status).toBe(401);
  });
});
