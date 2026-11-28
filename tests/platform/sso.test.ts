import { ssoJti } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { call, setEnv, testD1, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { adminHomeUrl, signAdminSsoToken, verifyAdminSsoToken } from '../../src/server/platform/sso';

const SECRET = 's'.repeat(40);
const now = () => Math.floor(Date.now() / 1000);

let seq = 0;
function claims(overrides: Record<string, unknown> = {}) {
  const t = now();
  return { aud: 'admin-sso', iat: t, exp: t + 60, jti: `jti-test-${++seq}-0000`, sub: 'ops@example.test', ...overrides };
}

// 発行元の手順を、sign 関数を使わずに書いた版（外部の発行元との互換を確かめる）
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

async function issue(secret: string, payload: object): Promise<string> {
  const encoded = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${encoded}.${b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded)))}`;
}

async function sso(token: string) {
  return call('GET', `/admin/sso?token=${encodeURIComponent(token)}`);
}

function expectSecurityHeaders(res: { headers: Headers }) {
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
}

describe('GET /admin/sso', () => {
  it('ADMIN_SSO_SECRET が無ければ 404（登録の無いパスと同じ）', async () => {
    const res = await sso(await issue(SECRET, claims()));
    expect(res.status).toBe(404);
  });

  it('正しいトークンで env API_KEY の cookie を張り、管理画面へ 302', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET });
    const res = await sso(await issue(SECRET, claims()));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    expectSecurityHeaders(res);
    const session = res.setCookie('lh_admin_session')!;
    expect(session.value).toBe(FAKE_ENV_KEY);
    expect(session.attributes).toEqual({ path: '/', httponly: true, secure: true, samesite: 'Lax', 'max-age': '604800' });
    expect(res.setCookie('lh_csrf')!.value).toMatch(/^[0-9a-f-]{36}$/);

    // 張った cookie でそのまま API を呼べる
    const me = await call('GET', '/api/staff/me', { cookies: { lh_admin_session: session.value } });
    expect(me.json().data.id).toBe('env-owner');
  });

  it('同じトークンの2回目はリプレイとして 403', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET });
    const token = await issue(SECRET, claims());
    expect((await sso(token)).status).toBe(302);
    const replay = await sso(token);
    expect(replay.status).toBe(403);
    expect(replay.setCookies).toEqual([]);
  });

  it('期限の過ぎた jti の行を消す', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET });
    await testDb().insert(ssoJti).values({ jti: 'old-jti-00000', exp: now() - 10 });
    await sso(await issue(SECRET, claims()));
    const rows = await testDb().select().from(ssoJti);
    expect(rows.map((r) => r.jti)).not.toContain('old-jti-00000');
    expect(rows).toHaveLength(1);
  });

  it.each([
    ['トークンなし', async () => ''],
    ['署名の誤り', async () => issue('x'.repeat(40), claims())],
    ['aud の誤り', async () => issue(SECRET, claims({ aud: 'other' }))],
    ['期限切れ', async () => issue(SECRET, claims({ iat: now() - 120, exp: now() - 60 }))],
    ['有効期間が 300 秒を超える', async () => issue(SECRET, claims({ exp: now() + 301 }))],
    ['iat が 60 秒より先', async () => issue(SECRET, claims({ iat: now() + 120, exp: now() + 180 }))],
    ['jti の形の誤り', async () => issue(SECRET, claims({ jti: 'short' }))],
    ['sub が長すぎる', async () => issue(SECRET, claims({ sub: 'a'.repeat(201) }))],
    ['`.` が2つ', async () => `${await issue(SECRET, claims())}.x`],
  ])('%s は同じ 403 の画面', async (_label, make) => {
    setEnv({ ADMIN_SSO_SECRET: SECRET });
    const res = await sso(await make());
    expect(res.status).toBe(403);
    expect(res.text).toContain('ログインできませんでした');
    expect(res.text).toContain('このリンクは無効か、既に使用されています。');
    expect(res.setCookies).toEqual([]);
    expectSecurityHeaders(res);
  });

  it('secret が 32 文字未満なら 500 の設定エラー', async () => {
    setEnv({ ADMIN_SSO_SECRET: 'short-secret' });
    const res = await sso(await issue('short-secret', claims()));
    expect(res.status).toBe(500);
    expect(res.text).toContain('ADMIN_SSO_SECRET は 32 文字以上で設定してください。');
  });

  it('API_KEY が無ければ 500', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET, API_KEY: '' });
    const res = await sso(await issue(SECRET, claims()));
    expect(res.status).toBe(500);
    expect(res.text).toContain('API_KEY が設定されていません。');
  });

  it('cookie の設定が食い違っていれば 500', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET, ADMIN_ORIGIN: 'https://admin.pages.dev', WORKER_URL: 'https://api.workers.dev' });
    const res = await sso(await issue(SECRET, claims()));
    expect(res.status).toBe(500);
    expect(res.text).toContain('cross-site');
  });

  it('sso_jti が使えなければ、セッションを出さずに 500', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET });
    testD1().sqlite.exec('DROP TABLE sso_jti');
    const res = await sso(await issue(SECRET, claims()));
    expect(res.status).toBe(500);
    expect(res.text).toContain('SSO のリプレイ防止テーブルを利用できません。');
    expect(res.setCookies).toEqual([]);
  });

  it('ADMIN_ORIGIN があれば、その origin へ飛ばす', async () => {
    setEnv({ ADMIN_SSO_SECRET: SECRET, ADMIN_ORIGIN: 'https://admin.linecast.test' });
    const res = await sso(await issue(SECRET, claims()));
    expect(res.headers.get('location')).toBe('https://admin.linecast.test');
  });
});

describe('adminHomeUrl', () => {
  it.each([
    [{ ADMIN_ORIGIN: 'https://a.test', ADMIN_PUBLIC_URL: 'https://a.test/console/' }, 'https://a.test/console'],
    [{ ADMIN_ORIGIN: 'https://a.test,https://b.test', ADMIN_PUBLIC_URL: 'https://b.test/x' }, 'https://a.test'],
    [{ ADMIN_PUBLIC_URL: 'https://p.test/' }, 'https://p.test'],
    [{ ADMIN_PUBLIC_URL: 'not a url' }, '/'],
    [{}, '/'],
  ])('%j → %s', (env, expected) => {
    expect(adminHomeUrl(env)).toBe(expected);
  });
});

describe('verifyAdminSsoToken', () => {
  it('sign と verify が往復し、claim の順と非 ASCII の sub に依らない', async () => {
    const t = now();
    const token = await signAdminSsoToken(SECRET, { aud: 'admin-sso', iat: t, exp: t + 60, jti: 'abcdefgh-1', sub: '野田 修一' });
    const result = await verifyAdminSsoToken(SECRET, token, t);
    expect(result).toEqual({ ok: true, payload: { aud: 'admin-sso', iat: t, exp: t + 60, jti: 'abcdefgh-1', sub: '野田 修一' } });
    const reordered = await issue(SECRET, { sub: 'x', jti: 'abcdefgh-2', exp: t + 60, iat: t, aud: 'admin-sso' });
    expect((await verifyAdminSsoToken(SECRET, reordered, t)).ok).toBe(true);
  });

  it('exp と iat が整数でなければ malformed', async () => {
    const t = now();
    const token = await issue(SECRET, { aud: 'admin-sso', iat: t + 0.5, exp: t + 60, jti: 'abcdefgh-3' });
    expect(await verifyAdminSsoToken(SECRET, token, t)).toEqual({ ok: false, reason: 'malformed' });
  });
});
