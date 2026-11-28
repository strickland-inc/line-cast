import { notificationRules, notifications } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { call, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { keys } from './ops-fixtures';

const auth = { bearer: FAKE_ENV_KEY };

async function makeNotification(values: Partial<typeof notifications.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(notifications)
    .values({ id: crypto.randomUUID(), eventType: 'quota', title: 't', body: 'b', channel: 'dashboard', ...values })
    .returning();
  return row!;
}

describe('/api/notifications/rules', () => {
  it('作って、読んで、変えて、消す', async () => {
    const created = await call('POST', '/api/notifications/rules', { ...auth, json: { name: 'r', eventType: 'friend_add' } });
    expect(created.status).toBe(201);
    const rule = created.json().data;
    expect(rule).toEqual({ id: expect.any(String), name: 'r', eventType: 'friend_add', channels: ['dashboard'], createdAt: expect.any(String) });

    const one = await call('GET', `/api/notifications/rules/${rule.id}`, auth);
    expect(one.json().data).toEqual({
      id: rule.id,
      name: 'r',
      eventType: 'friend_add',
      conditions: {},
      channels: ['dashboard'],
      isActive: true,
      createdAt: rule.createdAt,
    });

    const updated = await call('PUT', `/api/notifications/rules/${rule.id}`, {
      ...auth,
      json: { isActive: false, channels: ['webhook'], conditions: { tagId: 't' } },
    });
    expect(updated.json().data).toEqual({ id: rule.id, name: 'r', eventType: 'friend_add', channels: ['webhook'], isActive: false });

    const list = await call('GET', '/api/notifications/rules', auth);
    expect(list.json().data).toEqual([expect.objectContaining({ id: rule.id, conditions: { tagId: 't' }, updatedAt: expect.any(String) })]);

    expect((await call('DELETE', `/api/notifications/rules/${rule.id}`, auth)).json()).toEqual({ success: true, data: null });
    expect((await call('DELETE', '/api/notifications/rules/none', auth)).status).toBe(200);
  });

  it('lineAccountId でそのアカウントの行だけ返す', async () => {
    await testDb().insert(notificationRules).values([
      { id: 'r1', name: 'a', eventType: 'x', lineAccountId: 'acc1' },
      { id: 'r2', name: 'b', eventType: 'x' },
    ]);
    const res = await call('GET', '/api/notifications/rules?lineAccountId=acc1', auth);
    expect(res.json().data.map((r: { id: string }) => r.id)).toEqual(['r1']);
  });

  it('入力の誤りは 400、無ければ 404', async () => {
    const missing = await call('POST', '/api/notifications/rules', { ...auth, json: { name: 'r' } });
    expect(missing.status).toBe(400);
    expect(missing.json()).toEqual({ success: false, error: 'name and eventType are required' });
    const badChannels = await call('POST', '/api/notifications/rules', { ...auth, json: { name: 'r', eventType: 'x', channels: 'dashboard' } });
    expect(badChannels.status).toBe(400);
    for (const method of ['GET', 'PUT'] as const) {
      const res = await call(method, '/api/notifications/rules/none', { ...auth, json: method === 'PUT' ? {} : undefined });
      expect(res.status).toBe(404);
      expect(res.json()).toEqual({ success: false, error: 'Not found' });
    }
  });

  it('staff でも使える。未認証は 401', async () => {
    const k = await keys();
    expect((await call('GET', '/api/notifications/rules', { bearer: k.staff })).status).toBe(200);
    expect((await call('GET', '/api/notifications/rules')).status).toBe(401);
  });
});

describe('GET /api/notifications', () => {
  it('新しい順に、status・lineAccountId・limit で絞る', async () => {
    await makeNotification({ id: 'n1', createdAt: '2026-01-01T00:00:00.000', status: 'sent', lineAccountId: 'acc1', metadata: '{"a":1}' });
    await makeNotification({ id: 'n2', createdAt: '2026-01-02T00:00:00.000' });
    await makeNotification({ id: 'n3', createdAt: '2026-01-03T00:00:00.000', lineAccountId: 'acc1' });

    const all = await call('GET', '/api/notifications', auth);
    expect(all.json().data.map((n: { id: string }) => n.id)).toEqual(['n3', 'n2', 'n1']);
    expect(all.json().data[2]).toEqual({
      id: 'n1',
      ruleId: null,
      eventType: 'quota',
      title: 't',
      body: 'b',
      channel: 'dashboard',
      status: 'sent',
      metadata: { a: 1 },
      createdAt: '2026-01-01T00:00:00.000',
    });
    const get = async (qs: string) => (await call('GET', `/api/notifications?${qs}`, auth)).json().data.map((n: { id: string }) => n.id);
    expect(await get('status=sent')).toEqual(['n1']);
    expect(await get('lineAccountId=acc1')).toEqual(['n3', 'n1']);
    expect(await get('lineAccountId=acc1&status=pending')).toEqual(['n3']);
    expect(await get('limit=1')).toEqual(['n3']);
    expect(await get('limit=abc')).toHaveLength(3);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/notifications')).status).toBe(401);
  });
});
