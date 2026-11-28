import { describe, expect, it } from 'vite-plus/test';
import { isAllowedAdminOrigin, isCrossSite, registrableDomain, resolveCorsOrigin } from '../../src/server/auth/admin-config';
import { call, createStaff, setEnv } from '../helpers';

const TOO_MANY = { success: false, error: 'Too many requests. Please try again later.' };

async function hit(times: number, path: string, options: Parameters<typeof call>[2] = {}) {
  let last;
  for (let i = 0; i < times; i++) last = await call('GET', path, options);
  return last!;
}

describe('レート制限', () => {
  it('トークンの無い要求は IP ごとに 100 回/分。超えると 429 と Retry-After', async () => {
    const ip = { headers: { 'cf-connecting-ip': '198.51.100.1' } };
    const hundredth = await hit(100, '/api/health', ip);
    expect(hundredth.status).toBe(200);
    expect(hundredth.headers.get('x-ratelimit-remaining')).toBe('0');
    const over = await call('GET', '/api/health', ip);
    expect(over.status).toBe(429);
    expect(over.json()).toEqual(TOO_MANY);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    // 別の IP は別に数える
    expect((await call('GET', '/api/health', { headers: { 'cf-connecting-ip': '198.51.100.2' } })).status).toBe(200);
  });

  it('トークンつきは 1000 回/分。残りを X-RateLimit-Remaining で返す', async () => {
    const staff = await createStaff();
    const first = await call('GET', '/api/auth/session', { bearer: staff.apiKey });
    expect(first.headers.get('x-ratelimit-remaining')).toBe('999');
    const second = await call('GET', '/api/auth/session', { cookies: { lh_admin_session: staff.apiKey } });
    // cookie と Bearer は同じ鍵（先頭 16 文字）で数える
    expect(second.headers.get('x-ratelimit-remaining')).toBe('998');
  });

  it('/webhook はトークンがあっても IP ごとの 100 回', async () => {
    const res = await call('POST', '/webhook', { bearer: 'test-env-api-key', headers: { 'cf-connecting-ip': '198.51.100.3' } });
    expect(res.headers.get('x-ratelimit-remaining')).toBe('99');
  });

  it('/r/* は数えない', async () => {
    const res = await call('GET', '/r/abc');
    expect(res.headers.get('x-ratelimit-remaining')).toBeNull();
  });

  it('IP を示すヘッダが無ければ x-forwarded-for の先頭、それも無ければ同じ鍵', async () => {
    await hit(100, '/api/health', { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } });
    expect((await call('GET', '/api/health', { headers: { 'x-forwarded-for': '203.0.113.9' } })).status).toBe(429);
    expect((await call('GET', '/api/health')).status).toBe(200);
  });
});

describe('CORS', () => {
  it('Origin が無ければ自分の origin を返す', () => {
    expect(resolveCorsOrigin({}, undefined, 'https://api.example.com/api/x')).toBe('https://api.example.com');
  });

  it('同じ origin と ADMIN_ORIGIN にあるものだけを反射する', () => {
    const env = { ADMIN_ORIGIN: 'https://admin.example.com, https://other.example.org/' };
    expect(resolveCorsOrigin(env, 'https://api.example.com', 'https://api.example.com/api/x')).toBe('https://api.example.com');
    expect(resolveCorsOrigin(env, 'https://admin.example.com', 'https://api.example.com/api/x')).toBe('https://admin.example.com');
    expect(resolveCorsOrigin(env, 'https://other.example.org', 'https://api.example.com/api/x')).toBe('https://other.example.org');
    expect(resolveCorsOrigin(env, 'https://evil.example.net', 'https://api.example.com/api/x')).toBe('');
  });

  it('Pages のプレビューの origin は、同じプロジェクトなら許す', () => {
    expect(isAllowedAdminOrigin('https://abc123.my-admin.pages.dev', 'https://my-admin.pages.dev')).toBe(true);
    expect(isAllowedAdminOrigin('https://abc123.other.pages.dev', 'https://my-admin.pages.dev')).toBe(false);
  });

  it('Worker が loopback なら loopback の Origin を許す', () => {
    expect(resolveCorsOrigin({}, 'http://localhost:3001', 'http://localhost:8787/api/x')).toBe('http://localhost:3001');
    expect(resolveCorsOrigin({}, 'http://localhost:3001', 'https://api.example.com/api/x')).toBe('');
  });

  it('*.pages.dev と *.workers.dev は別サイト', () => {
    expect(registrableDomain('a.b.workers.dev')).toBe('b.workers.dev');
    expect(isCrossSite('https://admin.pages.dev', 'https://api.workers.dev')).toBe(true);
    expect(isCrossSite('https://admin.example.com', 'https://api.example.com')).toBe(false);
  });

  it('アプリ全体で: 許可した origin には資格情報つきの CORS ヘッダ、ほかには付けない', async () => {
    setEnv({ ADMIN_ORIGIN: 'https://admin.example.com' });
    const allowed = await call('GET', '/api/health', { headers: { Origin: 'https://admin.example.com' } });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://admin.example.com');
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true');
    const denied = await call('GET', '/api/health', { headers: { Origin: 'https://evil.example.net' } });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('プリフライトは認証より前に 204 で返す', async () => {
    setEnv({ ADMIN_ORIGIN: 'https://admin.example.com' });
    const res = await call('OPTIONS', '/api/friends', {
      headers: { Origin: 'https://admin.example.com', 'Access-Control-Request-Method': 'POST' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toBe('Content-Type,Authorization,X-CSRF-Token,x-admin-api-key,Idempotency-Key');
    expect(res.headers.get('access-control-max-age')).toBe('600');
  });
});
