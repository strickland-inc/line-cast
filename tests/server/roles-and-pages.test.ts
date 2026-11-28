import { Hono } from 'hono';
import { describe, expect, it } from 'vite-plus/test';
import { apiAuthGuard } from '../../src/server/auth/guard';
import { requirePageStaff } from '../../src/server/auth/page';
import { requireRole } from '../../src/server/auth/roles';
import { createStaff } from '../helpers';

function roleApp() {
  const app = new Hono();
  app.use(apiAuthGuard);
  app.delete('/api/staff/:id', requireRole('owner'), (c) => c.json({ success: true, data: null }));
  app.post('/api/broadcasts/:id/send', requireRole('owner', 'admin'), (c) => c.json({ success: true, data: null }));
  return app;
}

describe('requireRole', () => {
  it.each([
    ['owner', 200],
    ['admin', 403],
    ['staff', 403],
  ] as const)('owner だけの操作: %s は %i', async (role, status) => {
    const staff = await createStaff({ role });
    const res = await roleApp().request('/api/staff/x', { method: 'DELETE', headers: { Authorization: `Bearer ${staff.apiKey}` } });
    expect(res.status).toBe(status);
    if (status === 403) expect(await res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
  });

  it.each([
    ['owner', 200],
    ['admin', 200],
    ['staff', 403],
  ] as const)('owner・admin の操作: %s は %i。文言は先頭の役割', async (role, status) => {
    const staff = await createStaff({ role });
    const res = await roleApp().request('/api/broadcasts/b/send', { method: 'POST', headers: { Authorization: `Bearer ${staff.apiKey}` } });
    expect(res.status).toBe(status);
    if (status === 403) expect(await res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
  });

  it('env の API_KEY は owner として通る', async () => {
    const res = await roleApp().request('/api/staff/x', { method: 'DELETE', headers: { Authorization: 'Bearer test-env-api-key' } });
    expect(res.status).toBe(200);
  });

  it('門を通っていなければ 403', async () => {
    const app = new Hono();
    app.get('/x', requireRole('staff'), (c) => c.text('ok'));
    expect((await app.request('/x')).status).toBe(403);
  });
});

describe('requirePageStaff', () => {
  function pageApp(...roles: Parameters<typeof requirePageStaff> extends [unknown, ...infer R] ? R : never) {
    const app = new Hono();
    app.on(['GET', 'POST'], '/admin/page', async (c) => {
      const staff = await requirePageStaff(c, ...roles);
      return c.json(staff);
    });
    return app;
  }

  it('cookie が無ければ /admin/login へ 302。POST は 303', async () => {
    const get = await pageApp().request('/admin/page');
    expect(get.status).toBe(302);
    expect(get.headers.get('location')).toBe('/admin/login');
    const post = await pageApp().request('/admin/page', { method: 'POST' });
    expect(post.status).toBe(303);
  });

  it('cookie が有効ならスタッフを返す', async () => {
    const staff = await createStaff({ role: 'admin' });
    const res = await pageApp().request('/admin/page', { headers: { Cookie: `lh_admin_session=${staff.apiKey}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: staff.id, name: staff.name, role: 'admin' });
  });

  it('役割が合わなければ 403', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await pageApp('owner').request('/admin/page', { headers: { Cookie: `lh_admin_session=${staff.apiKey}` } });
    expect(res.status).toBe(403);
  });
});
