import { incomingWebhookReplays, incomingWebhooks, outgoingWebhooks } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { hmacSha256Hex, pruneIncomingWebhookReplays, verifyIncomingDelivery } from '../../src/server/webhooks';
import { call, cookieSession, createStaff, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';
import { stubExternal } from './_external';

const SECRET = 's'.repeat(32);
let owner: StaffRow;
let admin: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  owner = await createStaff({ role: 'owner' });
  admin = await createStaff({ role: 'admin' });
  member = await createStaff({ role: 'staff' });
});

async function insertIncoming(values: Partial<typeof incomingWebhooks.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(incomingWebhooks)
    .values({ id: crypto.randomUUID(), name: 'in', sourceType: 'shopify', secret: SECRET, ...values })
    .returning();
  return row!;
}

async function insertOutgoing(values: Partial<typeof outgoingWebhooks.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(outgoingWebhooks)
    .values({ id: crypto.randomUUID(), name: 'out', url: 'https://hooks.example.test/a', eventTypes: '["friend_add"]', secret: SECRET, ...values })
    .returning();
  return row!;
}

describe('/api/webhooks/incoming', () => {
  it('admin が作ると secret をこの1回だけ返し、一覧では hasSecret だけ返す', async () => {
    const res = await call('POST', '/api/webhooks/incoming', { bearer: admin.apiKey, json: { name: 'Shop', sourceType: 'shopify', secret: SECRET } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ name: 'Shop', sourceType: 'shopify', secret: SECRET, isActive: true });

    const list = await call('GET', '/api/webhooks/incoming', { bearer: member.apiKey });
    expect(list.status).toBe(200);
    expect(list.json().data[0]).toMatchObject({ name: 'Shop', hasSecret: true });
    expect(list.text).not.toContain(SECRET);
  });

  it('sourceType を省くと custom', async () => {
    const res = await call('POST', '/api/webhooks/incoming', { bearer: owner.apiKey, json: { name: 'X', secret: SECRET } });
    expect(res.json().data.sourceType).toBe('custom');
  });

  it('staff の役割では作れない（403）', async () => {
    const res = await call('POST', '/api/webhooks/incoming', { bearer: member.apiKey, json: { name: 'X', secret: SECRET } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/webhooks/incoming')).status).toBe(401);
  });

  it('入力の誤りは 400', async () => {
    const noName = await call('POST', '/api/webhooks/incoming', { bearer: owner.apiKey, json: { secret: SECRET } });
    expect(noName.json()).toEqual({ success: false, error: 'name is required' });
    const short = await call('POST', '/api/webhooks/incoming', { bearer: owner.apiKey, json: { name: 'a', secret: 'short' } });
    expect(short.status).toBe(400);
    expect(short.json().error).toBe('secret must be at least 32 characters');
  });

  it('PUT は更新し、短い secret のまま有効化しようとすると 400、無い id は 404', async () => {
    const legacy = await insertIncoming({ secret: null, isActive: 0 });
    const blocked = await call('PUT', `/api/webhooks/incoming/${legacy.id}`, { bearer: owner.apiKey, json: { isActive: true } });
    expect(blocked.status).toBe(400);
    expect(blocked.json().error).toMatch(/^Cannot activate webhook: secret must be at least 32 characters/);

    const updated = await call('PUT', `/api/webhooks/incoming/${legacy.id}`, {
      bearer: owner.apiKey,
      json: { name: 'renamed', secret: SECRET, isActive: true },
    });
    expect(updated.status).toBe(200);
    expect(updated.json().data).toEqual({ id: legacy.id, name: 'renamed', sourceType: 'shopify', hasSecret: true, isActive: true });

    const typeError = await call('PUT', `/api/webhooks/incoming/${legacy.id}`, { bearer: owner.apiKey, json: { isActive: 'yes' } });
    expect(typeError.json()).toEqual({ success: false, error: 'isActive must be a boolean' });

    const missing = await call('PUT', '/api/webhooks/incoming/nope', { bearer: owner.apiKey, json: { name: 'a' } });
    expect(missing.status).toBe(404);
  });

  it('DELETE は無い id でも成功する。cookie では CSRF が要る', async () => {
    const row = await insertIncoming();
    const res = await call('DELETE', `/api/webhooks/incoming/${row.id}`, cookieSession(admin.apiKey));
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(incomingWebhooks).where(eq(incomingWebhooks.id, row.id))).toHaveLength(0);
    expect((await call('DELETE', '/api/webhooks/incoming/nope', { bearer: admin.apiKey })).status).toBe(200);
    const noCsrf = await call('DELETE', `/api/webhooks/incoming/${row.id}`, { cookies: { lh_admin_session: admin.apiKey } });
    expect(noCsrf.status).toBe(403);
  });
});

describe('POST /api/webhooks/incoming/:id/receive', () => {
  async function signedHeaders(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) {
    return {
      'X-Webhook-Timestamp': String(timestamp),
      'X-Webhook-Signature': await hmacSha256Hex(secret, `${timestamp}.${body}`),
      'content-type': 'application/json',
    };
  }

  it('タイムスタンプ付きの署名が合えば受け、購読している送信 Webhook へ流す', async () => {
    const hook = await insertIncoming();
    await insertOutgoing({ eventTypes: '["incoming_webhook.shopify"]' });
    const calls = stubExternal();
    const body = JSON.stringify({ order: 1 });
    const res = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body, headers: await signedHeaders(SECRET, body) });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { received: true, source: 'shopify' } });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({
      event: 'incoming_webhook.shopify',
      data: { eventData: { webhookId: hook.id, source: 'shopify', payload: { order: 1 } } },
    });
  });

  it('署名が違えば 401 Invalid signature', async () => {
    const hook = await insertIncoming();
    const body = '{}';
    const headers = await signedHeaders('x'.repeat(32), body);
    const res = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body, headers });
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Invalid signature' });
  });

  it('タイムスタンプが5分を過ぎていれば 401。タイムスタンプなしで新しい形の署名なら古い形として照合して 401', async () => {
    const hook = await insertIncoming();
    const body = '{}';
    const stale = await signedHeaders(SECRET, body, Math.floor(Date.now() / 1000) - 301);
    const res = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body, headers: stale });
    expect(res.status).toBe(401);
    expect(res.json().error).toBe('Webhook timestamp is outside the allowed window');

    const headers = await signedHeaders(SECRET, body);
    const noTs = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, {
      body,
      headers: { 'X-Webhook-Signature': headers['X-Webhook-Signature'] },
    });
    expect(noTs.status).toBe(401);
    expect(noTs.json()).toEqual({ success: false, error: 'Invalid signature' });

    const noSig = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body });
    expect(noSig.json()).toEqual({ success: false, error: 'X-Webhook-Signature header is required' });
  });

  it('本文の署名を古い形（タイムスタンプなし）で付けても通らない', async () => {
    const hook = await insertIncoming();
    const body = '{}';
    const res = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, {
      body,
      headers: { 'X-Webhook-Timestamp': String(Math.floor(Date.now() / 1000)), 'X-Webhook-Signature': await hmacSha256Hex(SECRET, body) },
    });
    expect(res.status).toBe(401);
  });

  it('タイムスタンプの無い古い形（本文だけの署名）も受け、同じ署名の 24 時間以内の再送は処理しない', async () => {
    const hook = await insertIncoming();
    await insertOutgoing({ eventTypes: '["incoming_webhook.shopify"]' });
    const calls = stubExternal();
    const body = JSON.stringify({ order: 2 });
    const headers = { 'X-Webhook-Signature': await hmacSha256Hex(SECRET, body), 'content-type': 'application/json' };

    const first = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body, headers });
    expect(first.status).toBe(200);
    expect(first.json()).toEqual({ success: true, data: { received: true, source: 'shopify' } });
    expect(calls).toHaveLength(1);
    const stored = await testDb().select().from(incomingWebhookReplays);
    expect(stored).toMatchObject([{ signature: headers['X-Webhook-Signature'], incomingWebhookId: hook.id }]);

    const replay = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body, headers });
    expect(replay.status).toBe(200);
    expect(replay.json()).toEqual({ success: true, data: { received: true, source: 'shopify', duplicate: true } });
    expect(calls).toHaveLength(1);

    // 別の本文は別の署名なので通る。古い形でも署名が違えば 401
    const other = JSON.stringify({ order: 3 });
    const otherRes = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, {
      body: other,
      headers: { 'X-Webhook-Signature': await hmacSha256Hex(SECRET, other) },
    });
    expect(otherRes.json().data).toEqual({ received: true, source: 'shopify' });
    const forged = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, {
      body: other,
      headers: { 'X-Webhook-Signature': await hmacSha256Hex('x'.repeat(32), other) },
    });
    expect(forged.status).toBe(401);
  });

  it('古い形の署名は 24 時間を過ぎたら受け直し、cron の掃除で消える', async () => {
    const hook = await insertIncoming();
    const body = '{"a":1}';
    const signature = await hmacSha256Hex(SECRET, body);
    const day = 24 * 3600;
    const now = Math.floor(Date.now() / 1000);
    const first = await verifyIncomingDelivery({ id: hook.id, rawBody: body, signature, timestamp: undefined, nowSeconds: now - day - 60 });
    expect(first).toMatchObject({ scheme: 'legacy', duplicate: false });
    const again = await verifyIncomingDelivery({ id: hook.id, rawBody: body, signature, timestamp: undefined, nowSeconds: now });
    expect(again.duplicate).toBe(false);
    const third = await verifyIncomingDelivery({ id: hook.id, rawBody: body, signature, timestamp: undefined, nowSeconds: now });
    expect(third.duplicate).toBe(true);

    expect(await pruneIncomingWebhookReplays(new Date((now + day + 60) * 1000))).toBe(1);
    expect(await testDb().select().from(incomingWebhookReplays)).toHaveLength(0);
  });

  it('無効か無い webhook は 404、短い secret は 503、壊れた JSON は 400', async () => {
    const inactive = await insertIncoming({ isActive: 0 });
    expect((await call('POST', `/api/webhooks/incoming/${inactive.id}/receive`, { body: '{}' })).json()).toEqual({
      success: false,
      error: 'Webhook not found or inactive',
    });
    const weak = await insertIncoming({ secret: 'short' });
    const weakRes = await call('POST', `/api/webhooks/incoming/${weak.id}/receive`, { body: '{}' });
    expect(weakRes.status).toBe(503);
    expect(weakRes.json().error).toBe('Webhook is not configured for secure delivery');

    const hook = await insertIncoming();
    const bad = await call('POST', `/api/webhooks/incoming/${hook.id}/receive`, { body: 'not json', headers: await signedHeaders(SECRET, 'not json') });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'Invalid JSON body' });
  });
});

describe('/api/webhooks/outgoing', () => {
  it('作成は https だけ、secret はこの1回だけ返し、一覧は eventTypes を配列で返す', async () => {
    const res = await call('POST', '/api/webhooks/outgoing', {
      bearer: owner.apiKey,
      json: { name: 'CRM', url: 'https://hooks.example.test/crm', eventTypes: ['friend_add', 'tag_change'], secret: SECRET },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ url: 'https://hooks.example.test/crm', eventTypes: ['friend_add', 'tag_change'], secret: SECRET });

    const list = await call('GET', '/api/webhooks/outgoing', { bearer: member.apiKey });
    expect(list.json().data[0]).toMatchObject({ eventTypes: ['friend_add', 'tag_change'], hasSecret: true, isActive: true });
    expect(list.text).not.toContain(SECRET);
  });

  it('url の誤りは 400', async () => {
    const cases: Array<[unknown, string]> = [
      [undefined, 'url is required'],
      ['nope', 'url must be a valid absolute URL'],
      ['http://hooks.example.test', 'url must use https:// scheme'],
    ];
    for (const [url, error] of cases) {
      const res = await call('POST', '/api/webhooks/outgoing', { bearer: owner.apiKey, json: { name: 'a', url, secret: SECRET } });
      expect(res.status).toBe(400);
      expect(res.json().error).toBe(error);
    }
  });

  it('staff の役割では変えられない、未認証は 401', async () => {
    const row = await insertOutgoing();
    expect((await call('PUT', `/api/webhooks/outgoing/${row.id}`, { bearer: member.apiKey, json: { name: 'x' } })).status).toBe(403);
    expect((await call('DELETE', `/api/webhooks/outgoing/${row.id}`, { bearer: member.apiKey })).status).toBe(403);
    expect((await call('GET', '/api/webhooks/outgoing')).status).toBe(401);
  });

  it('PUT で http の古い行を有効化しようとすると 400、更新は形を返す、DELETE は無い id でも成功', async () => {
    const legacy = await insertOutgoing({ url: 'http://hooks.example.test/old', isActive: 0 });
    const blocked = await call('PUT', `/api/webhooks/outgoing/${legacy.id}`, { bearer: owner.apiKey, json: { isActive: true } });
    expect(blocked.json()).toEqual({ success: false, error: 'Cannot activate webhook: url must use https:// scheme' });

    const updated = await call('PUT', `/api/webhooks/outgoing/${legacy.id}`, {
      bearer: owner.apiKey,
      json: { url: 'https://hooks.example.test/new', eventTypes: ['*'], isActive: true },
    });
    expect(updated.json().data).toEqual({
      id: legacy.id,
      name: 'out',
      url: 'https://hooks.example.test/new',
      eventTypes: ['*'],
      hasSecret: true,
      isActive: true,
    });
    expect((await call('PUT', '/api/webhooks/outgoing/nope', { bearer: owner.apiKey, json: {} })).status).toBe(404);
    expect((await call('DELETE', '/api/webhooks/outgoing/nope', { bearer: owner.apiKey })).json()).toEqual({ success: true, data: null });
  });
});
