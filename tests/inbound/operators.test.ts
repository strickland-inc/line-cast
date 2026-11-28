import { describe, expect, it } from 'vite-plus/test';
import { call, createStaff } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { makeOperator } from './crm-fixtures';

const bearer = FAKE_ENV_KEY;

describe('/api/operators', () => {
  it('作って一覧に出す（新しい順）', async () => {
    const old = await makeOperator({ createdAt: '2026-01-01T00:00:00.000' });
    const res = await call('POST', '/api/operators', { bearer, json: { name: '佐藤', email: 'sato@example.test' } });
    expect(res.status).toBe(201);
    const created = res.json().data;
    expect(created).toEqual({ id: expect.any(String), name: '佐藤', email: 'sato@example.test', role: 'operator' });
    const list = await call('GET', '/api/operators', { bearer });
    expect(list.json().data.map((o: { id: string }) => o.id)).toEqual([created.id, old.id]);
    expect(list.json().data[1]).toEqual({
      id: old.id,
      name: old.name,
      email: old.email,
      role: 'operator',
      isActive: true,
      createdAt: old.createdAt,
      updatedAt: old.updatedAt,
    });
  });

  it('name か email が無ければ 400', async () => {
    const res = await call('POST', '/api/operators', { bearer, json: { name: 'x' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'name and email are required' });
  });

  it('PUT は送った項目だけ変え、無ければ 404。DELETE は無くても成功', async () => {
    const staff = await createStaff({ role: 'staff' });
    const op = await makeOperator();
    const res = await call('PUT', `/api/operators/${op.id}`, { bearer: staff.apiKey, json: { isActive: false, role: 'admin' } });
    expect(res.json()).toEqual({ success: true, data: { id: op.id, name: op.name, email: op.email, role: 'admin', isActive: false } });
    expect((await call('PUT', '/api/operators/nope', { bearer, json: { name: 'x' } })).json()).toEqual({ success: false, error: 'Not found' });
    expect((await call('DELETE', `/api/operators/${op.id}`, { bearer })).json()).toEqual({ success: true, data: null });
    expect((await call('DELETE', '/api/operators/nope', { bearer })).json()).toEqual({ success: true, data: null });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/operators')).status).toBe(401);
    expect((await call('POST', '/api/operators', { json: {} })).status).toBe(401);
    expect((await call('PUT', '/api/operators/x', { json: {} })).status).toBe(401);
    expect((await call('DELETE', '/api/operators/x')).status).toBe(401);
  });
});
