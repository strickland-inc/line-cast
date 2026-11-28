import { Hono } from 'hono';
import { describe, expect, it } from 'vite-plus/test';
import { apiAccessFor, apiAuthGuard } from '../../src/server/auth/guard';
import { optionalStaff } from '../../src/server/auth/roles';
import { call, cookieSession, createStaff, setEnv } from '../helpers';

const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

describe('apiAccessFor: 公開と任意の一覧', () => {
  it.each([
    ['POST', '/api/forms/f1/submit'],
    ['POST', '/api/forms/f1/opened'],
    ['POST', '/api/forms/f1/partial'],
    ['POST', '/api/affiliates/click'],
    ['GET', '/api/rich-menu-images/groups/g1/page.png'],
    ['GET', '/api/liff/profile'],
    ['POST', '/api/liff/link'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/auth/logout'],
    ['POST', '/api/integrations/stripe/webhook'],
    ['POST', '/api/webhooks/incoming/w1/receive'],
    ['GET', '/api/booking/google-calendar/oauth/callback'],
    ['GET', '/api/qr'],
    ['GET', '/api/health'],
    // 共有の秘密をルートの中で照合する
    ['POST', '/api/meet-callback'],
  ])('%s %s は公開', (method, path) => {
    expect(apiAccessFor(method, path)).toBe('public');
  });

  it('GET /api/forms/:id は任意認証。PUT・DELETE は staff', () => {
    expect(apiAccessFor('GET', '/api/forms/f1')).toBe('optional');
    expect(apiAccessFor('PUT', '/api/forms/f1')).toBe('staff');
    expect(apiAccessFor('DELETE', '/api/forms/f1')).toBe('staff');
  });

  it.each([
    // 公開にしないもの
    ['POST', '/api/public/media-inquiries'],
    ['GET', '/api/rich-menu-groups/external/richmenu-abc/image'],
    // メソッドを限った公開
    ['POST', '/api/booking/google-calendar/oauth/callback'],
    ['GET', '/api/forms/f1/submit'],
    // 似ているが別のパス
    ['GET', '/api/forms/f1/responses'],
    ['GET', '/api/rich-menu-groups/external/abc/image/extra'],
    ['GET', '/api/auth/session'],
    ['GET', '/api/friends'],
  ])('%s %s は staff', (method, path) => {
    expect(apiAccessFor(method, path)).toBe('staff');
  });

  it.each(['/', '/admin/friends', '/webhook', '/t/abc', '/r/ref', '/auth/line', '/health', '/apix'])(
    '%s は /api でないので門を通らない',
    (path) => {
      expect(apiAccessFor('POST', path)).toBe('skip');
    },
  );
});

describe('認証の門（アプリ全体で）', () => {
  it('資格情報が無い /api は 401 Unauthorized', async () => {
    const res = await call('GET', '/api/friends');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });

  it('公開の /api は資格情報なしで門を通る（401 にならない）', async () => {
    for (const [method, path] of [
      ['POST', '/api/forms/f1/submit'],
      ['POST', '/api/affiliates/click'],
      ['GET', '/api/liff/x'],
      ['POST', '/api/webhooks/incoming/w1/receive'],
      ['GET', '/api/qr'],
    ] as const) {
      const res = await call(method, path);
      expect(res.status, `${method} ${path}`).not.toBe(401);
    }
  });

  it('外した2つ（meet-callback、media-inquiries）は資格情報なしだと 401', async () => {
    expect((await call('POST', '/api/meet-callback')).status).toBe(401);
    expect((await call('POST', '/api/public/media-inquiries')).status).toBe(401);
  });

  it('Bearer に有効なスタッフの api_key で通る', async () => {
    const staff = await createStaff({ role: 'admin' });
    const res = await call('GET', '/api/auth/session', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ id: staff.id, name: staff.name, role: 'admin' });
  });

  it('無効化したスタッフ（is_active=0）のキーは 401', async () => {
    const staff = await createStaff({ isActive: 0 });
    expect((await call('GET', '/api/auth/session', { bearer: staff.apiKey })).status).toBe(401);
  });

  it('env の API_KEY は owner（id env-owner）', async () => {
    const res = await call('GET', '/api/auth/session', { bearer: 'test-env-api-key' });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ id: 'env-owner', name: 'Owner', role: 'owner' });
  });

  it('env の LEGACY_API_KEY も owner。API_KEY と同じ値なら別扱いしない', async () => {
    setEnv({ LEGACY_API_KEY: 'old-key' });
    const res = await call('GET', '/api/auth/session', { bearer: 'old-key' });
    expect(res.json().data).toEqual({ id: 'env-owner', name: 'Owner', role: 'owner' });

    setEnv({ API_KEY: 'same', LEGACY_API_KEY: 'same' });
    expect((await call('GET', '/api/auth/session', { bearer: 'same' })).status).toBe(200);
    expect((await call('GET', '/api/auth/session', { bearer: 'old-key' })).status).toBe(401);
  });

  it('知らないキー、Bearer でない Authorization は 401', async () => {
    expect((await call('GET', '/api/auth/session', { bearer: 'nope' })).status).toBe(401);
    expect((await call('GET', '/api/auth/session', { headers: { Authorization: 'bearer test-env-api-key' } })).status).toBe(401);
    expect((await call('GET', '/api/auth/session', { headers: { Authorization: 'Basic abc' } })).status).toBe(401);
  });

  it('cookie lh_admin_session で GET は CSRF なしで通る', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/auth/session', { cookies: { lh_admin_session: staff.apiKey } });
    expect(res.status).toBe(200);
  });

  it('cookie で POST は X-CSRF-Token と lh_csrf が一致すれば門を通る（401・403 にならない）', async () => {
    const staff = await createStaff();
    const res = await call('POST', '/api/friends/x/tags', cookieSession(staff.apiKey));
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('cookie で POST は CSRF が合わなければ 403 CSRF token mismatch', async () => {
    const staff = await createStaff();
    const mismatch = await call('POST', '/api/friends', {
      cookies: { lh_admin_session: staff.apiKey, lh_csrf: 'a' },
      headers: { 'X-CSRF-Token': 'b' },
    });
    expect(mismatch.status).toBe(403);
    expect(mismatch.json()).toEqual({ success: false, error: 'CSRF token mismatch' });

    const noHeader = await call('DELETE', '/api/friends/1', { cookies: { lh_admin_session: staff.apiKey, lh_csrf: 'a' } });
    expect(noHeader.status).toBe(403);
    const noCookie = await call('PATCH', '/api/friends/1', {
      cookies: { lh_admin_session: staff.apiKey },
      headers: { 'X-CSRF-Token': 'a' },
    });
    expect(noCookie.status).toBe(403);
  });

  it('Bearer があれば cookie があっても CSRF を見ない', async () => {
    const staff = await createStaff();
    const res = await call('POST', '/api/friends', { bearer: staff.apiKey, cookies: { lh_admin_session: staff.apiKey } });
    expect(res.status).toBe(404);
  });

  it('cookie が無効なら CSRF より先に 401', async () => {
    const res = await call('POST', '/api/friends', cookieSession('wrong'));
    expect(res.status).toBe(401);
  });

  it('/api でないパス（管理画面のページなど）は門で止めない', async () => {
    const res = await call('GET', '/admin/anything');
    expect(res.status).not.toBe(401);
  });
});

describe('任意認証 GET /api/forms/:id', () => {
  const app = new Hono();
  app.use(apiAuthGuard);
  app.get('/api/forms/:id', (c) => c.json({ staff: optionalStaff(c) }));
  app.put('/api/forms/:id', (c) => c.json({ staff: optionalStaff(c) }));

  it('トークンが無くても通り、staff は無い', async () => {
    const res = await app.request('/api/forms/f1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ staff: null });
  });

  it('トークンが通れば staff が入る。間違ったトークンでも断らない', async () => {
    const ok = await app.request('/api/forms/f1', { headers: { Authorization: 'Bearer test-env-api-key' } });
    expect(await ok.json()).toEqual({ staff: { id: 'env-owner', name: 'Owner', role: 'owner' } });
    const bad = await app.request('/api/forms/f1', { headers: { Authorization: 'Bearer nope' } });
    expect(bad.status).toBe(200);
  });

  it('PUT は staff が要る', async () => {
    expect((await app.request('/api/forms/f1', { method: 'PUT' })).status).toBe(401);
  });
});
