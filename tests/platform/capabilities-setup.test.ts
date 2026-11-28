import { describe, expect, it } from 'vite-plus/test';
import { call, createStaff, setEnv } from '../helpers';

describe('GET /api/capabilities', () => {
  it('定数を返す（役割は問わない）', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await call('GET', '/api/capabilities', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({
      harness_kind: 'line',
      harness_version: '0.24.1',
      api_version: 1,
      min_app_version: '1.0.0',
      product: 'line-harness',
      platform: 'line',
      version: '0.24.1',
      connectorVersion: '2026-05-20',
      identity: { primaryKey: 'line_friend_id', supportedLinks: ['x_user_id', 'ig_igsid'] },
    });
    expect(data.features).toHaveLength(22);
    expect(data.features.slice(0, 3)).toEqual(['friends', 'broadcasts', 'scenarios']);
    expect(data.endpoints).toEqual({
      health: '/api/health',
      staffMe: '/api/staff/me',
      lineAccounts: '/api/line-accounts',
      friends: '/api/friends',
      broadcasts: '/api/broadcasts',
      scenarios: '/api/scenarios',
      trackedLinks: '/api/tracked-links',
      trackedLinkClicks: '/api/tracked-links/:id/clicks',
      forms: '/api/forms',
      tags: '/api/tags',
      chats: '/api/chats',
      liff: '/liff',
    });
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/capabilities');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Unauthorized' });
  });
});

describe('GET /setup', () => {
  it('認証なしで導入ガイドの HTML を返す。Webhook の URL は WORKER_URL', async () => {
    setEnv({ WORKER_URL: 'https://cast.example.test/' });
    const res = await call('GET', '/setup');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.text).toContain('<title>LINE CAST 導入ガイド</title>');
    expect(res.text.match(/<h1>/g)).toHaveLength(1);
    expect(res.text).toContain('https://cast.example.test/webhook');
    expect(res.text).toContain('Noto+Sans+JP');
    // tokens.css は `?raw` で埋め込む。vitest は CSS の import を空にするので、ここでは中身を確かめられない
    // （Vite の本来の変換で埋め込まれることは、2026-11-26 に ssrLoadModule で確かめた）
    expect(res.text).toContain('<style>');
    expect(res.text).toContain('var(--lc-color-text)');
    // 作らない道具（create-line-harness）は案内しない
    expect(res.text).not.toContain('create-line-harness');
  });

  it('WORKER_URL が無ければ要求の origin を使う', async () => {
    const res = await call('GET', '/setup');
    expect(res.text).toContain('https://linecast.test/webhook');
  });
});
