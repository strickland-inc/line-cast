import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { signGoogleOAuthState } from '../../src/server/calendar';
import { adminCalendarReturnUrl } from '../../src/server/booking/salon-calendar';
import { call, createLineAccount, setEnv, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { mockGoogle, TEST_TOKEN_KEY, type GoogleMock } from './helpers';
import { adminPath, insertSalonStaff, rows, salonFixture, type SalonFixture } from './salon-fixtures';

/** テストの中で作った鍵を PEM にする */
const PEM_LABEL = ['PRIVATE', 'KEY'].join(' ');
function toPem(b64: string): string {
  return `-----BEGIN ${PEM_LABEL}-----\n${b64}\n-----END ${PEM_LABEL}-----`;
}

let f: SalonFixture;
let key: string;
let google: GoogleMock;

beforeEach(async () => {
  f = await salonFixture();
  key = f.member.apiKey;
  setEnv({
    TOKEN_ENCRYPTION_KEY: TEST_TOKEN_KEY,
    GOOGLE_OAUTH_CLIENT_ID: 'test-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
    ADMIN_PUBLIC_URL: 'https://admin.example.test/console',
  });
  google = mockGoogle().calendarDefaults();
});

const path = (p: string) => adminPath(p, f.account.id);
const calendarPath = () => path(`/api/booking/admin/staff/${f.staffId}/google-calendar`);

async function connectionRow() {
  const [row] = await rows<{ refresh_token: string | null; access_token: string | null; auth_type: string; is_active: number; calendar_id: string }>(sql`
    SELECT refresh_token, access_token, auth_type, is_active, calendar_id FROM google_calendar_connections WHERE staff_id = ${f.staffId} ORDER BY created_at DESC`);
  return row;
}

describe('POST /api/booking/admin/staff/:id/google-calendar/oauth/start', () => {
  it('認可 URL を返す。state は API_KEY で署名される', async () => {
    const res = await call('POST', path(`/api/booking/admin/staff/${f.staffId}/google-calendar/oauth/start`), { bearer: key });
    expect(res.status).toBe(200);
    const url = new URL(res.json().authorization_url);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe('https://linecast.test/api/booking/google-calendar/oauth/callback');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('state')).toMatch(/^[\w-]+\.[\w-]+$/);
  });

  it('OAuth の設定が無ければ 503、暗号化の鍵が無ければ 503 token_encryption_not_configured', async () => {
    setEnv({ TOKEN_ENCRYPTION_KEY: undefined });
    const noKey = await call('POST', path(`/api/booking/admin/staff/${f.staffId}/google-calendar/oauth/start`), { bearer: key });
    expect(noKey.status).toBe(503);
    expect(noKey.json()).toEqual({ error: 'token_encryption_not_configured' });
    setEnv({ GOOGLE_OAUTH_CLIENT_ID: undefined });
    const res = await call('POST', path(`/api/booking/admin/staff/${f.staffId}/google-calendar/oauth/start`), { bearer: key });
    expect(res.json()).toEqual({ error: 'google_oauth_not_configured' });
  });

  it('認証なしは 401、別のアカウントのスタッフは 404', async () => {
    expect((await call('POST', path(`/api/booking/admin/staff/${f.staffId}/google-calendar/oauth/start`))).status).toBe(401);
    const foreign = await insertSalonStaff((await createLineAccount()).id);
    expect((await call('POST', path(`/api/booking/admin/staff/${foreign}/google-calendar/oauth/start`), { bearer: key })).status).toBe(404);
  });
});

describe('GET /api/booking/google-calendar/oauth/callback', () => {
  async function state(overrides: Record<string, unknown> = {}) {
    return signGoogleOAuthState({ accountId: f.account.id, staffId: f.staffId, expiresAt: Date.now() + 60_000, ...overrides }, FAKE_ENV_KEY);
  }

  it('code を交換し、refresh token を暗号化して保存し、管理画面へ戻す', async () => {
    google.on('POST', '/token', (req) =>
      req.form().get('grant_type') === 'authorization_code'
        ? { json: { access_token: 'acc-1', refresh_token: 'refresh-secret', expires_in: 3600 } }
        : { json: { access_token: 'acc-2' } },
    );
    const res = await call('GET', `/api/booking/google-calendar/oauth/callback?state=${await state()}&code=abc`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`https://admin.example.test/console/admin/booking/staff/shifts?staff_id=${f.staffId}&google=connected`);
    const row = await connectionRow();
    expect(row).toMatchObject({ auth_type: 'oauth', calendar_id: 'primary', is_active: 1 });
    expect(row!.refresh_token).toMatch(/^enc:v1:/);
    expect(row!.access_token).toMatch(/^enc:v1:/);
    expect(JSON.stringify(row)).not.toContain('refresh-secret');

    // 保存した接続で空き枠を引くと、復号した refresh token で access token を取り直す
    const day = new Date(Date.now() + 9 * 3600_000 + 86400_000).toISOString().slice(0, 10);
    await call('GET', path(`/api/booking/admin/availability?menu_id=${f.menuId}&from=${day}&to=${day}`), { bearer: key });
    const refresh = google.calls('POST', '/token').map((r) => r.form()).find((form) => form.get('grant_type') === 'refresh_token');
    expect(refresh?.get('refresh_token')).toBe('refresh-secret');
  });

  it('戻り先は /admin の下の画面になる（ADMIN_PUBLIC_URL が /admin で終わっても、パスが無くても）', () => {
    setEnv({ ADMIN_PUBLIC_URL: 'https://admin.example.test/admin' });
    expect(adminCalendarReturnUrl('s1', 'connected')).toBe('https://admin.example.test/admin/booking/staff/shifts?staff_id=s1&google=connected');
    setEnv({ ADMIN_PUBLIC_URL: 'https://admin.example.test' });
    expect(adminCalendarReturnUrl(null, 'error')).toBe('https://admin.example.test/admin/booking/staff/shifts?google=error');
  });

  it('state が不正なら google=error（staff_id なし）、拒否されたら google=denied', async () => {
    const bad = await call('GET', '/api/booking/google-calendar/oauth/callback?state=forged.sig&code=abc');
    expect(bad.status).toBe(302);
    expect(bad.headers.get('location')).toBe('https://admin.example.test/console/admin/booking/staff/shifts?google=error');
    const expired = await call('GET', `/api/booking/google-calendar/oauth/callback?state=${await state({ expiresAt: Date.now() - 1 })}&code=abc`);
    expect(expired.headers.get('location')).toContain('google=error');
    const denied = await call('GET', `/api/booking/google-calendar/oauth/callback?state=${await state()}&error=access_denied`);
    expect(denied.headers.get('location')).toContain('google=denied');
    expect(await connectionRow()).toBeUndefined();
  });
});

describe('/api/booking/admin/staff/:id/google-calendar', () => {
  it('PUT はサービスアカウント方式で接続し、GET で状況を返す', async () => {
    const { privateKey } = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
    setEnv({ GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@example.test', GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: toPem(pkcs8) });
    const put = await call('PUT', calendarPath(), { bearer: key, json: { calendar_id: ' salon@example.test ' } });
    expect(put.status).toBe(200);
    expect(put.json()).toMatchObject({ ok: true, calendar_id: 'salon@example.test' });
    expect(await connectionRow()).toMatchObject({ auth_type: 'service_account', calendar_id: 'salon@example.test', refresh_token: null });
    const get = await call('GET', calendarPath(), { bearer: key });
    expect(get.json()).toMatchObject({
      connection: { calendar_id: 'salon@example.test', auth_type: 'service_account', is_active: 1 },
      service_account: { configured: true, email: 'sa@example.test' },
      oauth: { configured: true },
    });
  });

  it('PUT の入力の誤りは 422、サービスアカウントが無ければ 503', async () => {
    expect((await call('PUT', calendarPath(), { bearer: key, json: { calendar_id: 'a\nb' } })).json()).toEqual({ error: 'invalid_calendar_id' });
    const res = await call('PUT', calendarPath(), { bearer: key, json: { calendar_id: 'x@example.test' } });
    expect(res.status).toBe(503);
    expect(res.json()).toEqual({ error: 'service_account_not_configured' });
  });

  it('DELETE は平文の行も復号なしで読み、失効させてから無効にする', async () => {
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, access_token, refresh_token, auth_type, is_active)
      VALUES (${crypto.randomUUID()}, 'primary', ${f.account.id}, ${f.staffId}, 'old-access', 'old-plain-refresh', 'oauth', 1)`);
    google.on('POST', '/revoke', { status: 200, text: '' });
    const res = await call('DELETE', calendarPath(), { bearer: key });
    expect(res.json()).toEqual({ ok: true });
    expect(google.calls('POST', '/revoke')[0]!.form().get('token')).toBe('old-plain-refresh');
    expect(await connectionRow()).toMatchObject({ is_active: 0, refresh_token: null, access_token: null });
  });

  it('平文の行は使ったときに暗号化し直す', async () => {
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, access_token, refresh_token, auth_type, is_active)
      VALUES (${crypto.randomUUID()}, 'primary', ${f.account.id}, ${f.staffId}, NULL, 'legacy-refresh', 'oauth', 1)`);
    const day = new Date(Date.now() + 9 * 3600_000 + 86400_000).toISOString().slice(0, 10);
    const res = await call('GET', path(`/api/booking/admin/availability?menu_id=${f.menuId}&from=${day}&to=${day}`), { bearer: key });
    expect(res.json().calendar_sync[0]).toMatchObject({ configured: true, ok: true });
    expect(google.calls('POST', '/token')[0]!.form().get('refresh_token')).toBe('legacy-refresh');
    expect((await connectionRow())!.refresh_token).toMatch(/^enc:v1:/);
  });

  it('認証なしは 401', async () => {
    expect((await call('GET', calendarPath())).status).toBe(401);
  });
});
