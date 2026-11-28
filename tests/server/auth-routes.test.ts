import { FAKE_ENV_KEY } from '../helpers/env';
import { describe, expect, it } from 'vite-plus/test';
import { call, createStaff, setEnv } from '../helpers';

describe('POST /api/auth/login', () => {
  it('スタッフの API キーで cookie を2つ張り、data と csrfToken を返す', async () => {
    const staff = await createStaff({ role: 'admin' });
    const res = await call('POST', '/api/auth/login', { json: { apiKey: `  ${staff.apiKey}  ` } });
    expect(res.status).toBe(200);
    const body = res.json();
    expect(body).toEqual({ success: true, data: { id: staff.id, name: staff.name, role: 'admin' }, csrfToken: expect.any(String) });
    expect(body.csrfToken).toMatch(/^[0-9a-f-]{36}$/);

    const session = res.setCookie('lh_admin_session')!;
    expect(session.value).toBe(staff.apiKey);
    expect(session.attributes).toEqual({ path: '/', httponly: true, secure: true, samesite: 'Lax', 'max-age': '604800' });

    const csrf = res.setCookie('lh_csrf')!;
    expect(csrf.value).toBe(body.csrfToken);
    expect(csrf.attributes).toEqual({ path: '/', secure: true, samesite: 'Lax', 'max-age': '604800' });
  });

  it('env の API_KEY でもログインできる（owner）', async () => {
    const res = await call('POST', '/api/auth/login', { json: { apiKey: FAKE_ENV_KEY } });
    expect(res.json().data).toEqual({ id: 'env-owner', name: 'Owner', role: 'owner' });
  });

  it.each([
    ['間違ったキー', { json: { apiKey: 'wrong' } }],
    ['空のキー', { json: { apiKey: '   ' } }],
    ['キーが無い', { json: {} }],
    ['文字列でないキー', { json: { apiKey: 123 } }],
    ['JSON でない本文', { body: 'apiKey=x', headers: { 'content-type': 'text/plain' } }],
  ])('%s は 401 Unauthorized で cookie を張らない', async (_label, options) => {
    const res = await call('POST', '/api/auth/login', options);
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(res.setCookies).toEqual([]);
  });

  it('ADMIN_ALLOW_CROSS_SITE=true と ADMIN_ORIGIN で SameSite=None', async () => {
    setEnv({ ADMIN_ALLOW_CROSS_SITE: 'true', ADMIN_ORIGIN: 'https://admin.pages.dev' });
    const res = await call('POST', '/api/auth/login', { json: { apiKey: FAKE_ENV_KEY } });
    expect(res.status).toBe(200);
    expect(res.setCookie('lh_admin_session')!.attributes.samesite).toBe('None');
  });

  it('ADMIN_COOKIE_SAMESITE は大小を問わず優先する', async () => {
    setEnv({ ADMIN_COOKIE_SAMESITE: 'STRICT' });
    const res = await call('POST', '/api/auth/login', { json: { apiKey: FAKE_ENV_KEY } });
    expect(res.setCookie('lh_csrf')!.attributes.samesite).toBe('Strict');
  });

  it('管理画面がクロスサイトなのに SameSite が None でなければ、照合より前に 500', async () => {
    setEnv({ ADMIN_ORIGIN: 'https://admin.pages.dev', WORKER_URL: 'https://api.workers.dev' });
    const res = await call('POST', '/api/auth/login', { json: { apiKey: 'wrong' } });
    expect(res.status).toBe(500);
    expect(res.json().success).toBe(false);
    expect(res.json().error).toContain('cross-site');
  });

  it('SameSite=None なのに ADMIN_ORIGIN が空なら 500', async () => {
    setEnv({ ADMIN_ALLOW_CROSS_SITE: 'true' });
    const res = await call('POST', '/api/auth/login', { json: { apiKey: FAKE_ENV_KEY } });
    expect(res.status).toBe(500);
    expect(res.json().error).toContain('ADMIN_ORIGIN is unset');
  });
});

describe('POST /api/auth/logout', () => {
  it('資格情報も CSRF も無くても、両方の cookie を消す', async () => {
    const res = await call('POST', '/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: null });
    expect(res.setCookies).toEqual([
      'lh_admin_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
      'lh_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
    ]);
  });

  it('設定に食い違いがあっても断らない', async () => {
    setEnv({ ADMIN_ALLOW_CROSS_SITE: 'true' });
    const res = await call('POST', '/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.setCookie('lh_csrf')!.attributes.samesite).toBe('None');
  });
});

describe('GET /api/auth/session', () => {
  it('lh_csrf があれば、その値を返し Set-Cookie を足さない', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/auth/session', { cookies: { lh_admin_session: staff.apiKey, lh_csrf: 'kept-token' } });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { id: staff.id, name: staff.name, role: 'staff' }, csrfToken: 'kept-token' });
    expect(res.setCookies).toEqual([]);
  });

  it('lh_csrf が無ければ新しく作って張る', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/auth/session', { cookies: { lh_admin_session: staff.apiKey } });
    const token = res.json().csrfToken;
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.setCookie('lh_csrf')!.value).toBe(token);
  });

  it('Bearer で呼んでも csrfToken を返し、lh_csrf を張る', async () => {
    const res = await call('GET', '/api/auth/session', { bearer: 'test-env-api-key' });
    expect(res.status).toBe(200);
    expect(res.setCookie('lh_csrf')).not.toBeNull();
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/auth/session');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Unauthorized' });
  });

  it('ログインで張った cookie で、そのまま使える', async () => {
    const staff = await createStaff();
    const login = await call('POST', '/api/auth/login', { json: { apiKey: staff.apiKey } });
    const cookies = {
      lh_admin_session: login.setCookie('lh_admin_session')!.value,
      lh_csrf: login.setCookie('lh_csrf')!.value,
    };
    const res = await call('GET', '/api/auth/session', { cookies });
    expect(res.json().csrfToken).toBe(cookies.lh_csrf);
  });
});
