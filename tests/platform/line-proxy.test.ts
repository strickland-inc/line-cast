import { chats, friends, messagesLog, notifications } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { clearPlanQuotaCache } from '../../src/server/platform/quota-alert';
import { findAllowRule } from '../../src/server/platform/line-proxy';
import { call, createFriend, createLineAccount, createStaff, flushWaitUntil, lineApi, monthlyLimitReply, setEnv, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const USER = `U${'a'.repeat(32)}`;
const text = (t: string) => ({ type: 'text', text: t });

beforeEach(() => clearPlanQuotaCache());

describe('許可リスト', () => {
  it.each([
    ['api', 'POST', '/v2/bot/message/push', 'any'],
    ['api', 'GET', `/v2/bot/profile/${USER}`, 'any'],
    ['api', 'POST', `/v2/bot/user/${USER}/richmenu/richmenu-abc`, 'any'],
    ['api', 'PUT', '/v2/bot/channel/webhook/endpoint', 'owner'],
    ['api', 'POST', '/v2/bot/channel/webhook/test', 'owner'],
    ['data', 'GET', '/v2/bot/message/123/content', 'any'],
    ['data', 'POST', '/v2/bot/richmenu/richmenu-abc/content', 'any'],
  ] as const)('%s %s %s は通す（%s）', (host, method, path, role) => {
    expect(findAllowRule(host, method, path)?.role).toBe(role);
  });

  it.each([
    ['api', 'DELETE', '/v2/bot/channel/webhook/endpoint'],
    ['api', 'POST', '/v2/bot/audienceGroup/upload'],
    ['api', 'GET', '/v2/bot/message/123/content'],
    ['data', 'GET', '/v2/bot/richmenu/../message/1/content'],
    ['api', 'POST', `/v2/bot/user/${USER}/linkToken`],
  ] as const)('%s %s %s は通さない', (host, method, path) => {
    expect(findAllowRule(host, method, path)).toBeNull();
  });
});

describe('ALL /line-api/*', () => {
  it('許可リストに無いパスは認証より前に 404 { message }', async () => {
    const res = await call('POST', '/line-api/v2/bot/audienceGroup/upload', { bearer: 'anything' });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ message: 'Not found' });
    expect(lineApi.requests).toHaveLength(0);
  });

  it('%2F で別のパスへ抜けられない', async () => {
    const account = await createLineAccount();
    const res = await call('GET', '/line-api-data/v2/bot/richmenu/..%2Fmessage%2F123/content', { bearer: account.channelAccessToken });
    expect(res.status).toBe(404);
    expect(lineApi.requests).toHaveLength(0);
  });

  it('Bearer が無ければ 401、知らないトークンも 401', async () => {
    for (const bearer of [undefined, 'unknown-token']) {
      const res = await call('GET', '/line-api/v2/bot/info', { bearer });
      expect(res.status).toBe(401);
      expect(res.json().message).toMatch(/^Authentication failed/);
    }
  });

  it('チャネルトークンの push を転送し、友だちを作って messages_log とチャットに残す', async () => {
    const account = await createLineAccount();
    lineApi.on('POST', '/v2/bot/message/push', { json: { sentMessages: [{ id: '1' }] }, headers: { 'x-line-request-id': 'req-1', 'x-other': 'x' } });
    lineApi.on('GET', `/v2/bot/profile/${USER}`, { json: { userId: USER, displayName: '太郎' } });

    const res = await call('POST', '/line-api/v2/bot/message/push', {
      bearer: account.channelAccessToken,
      json: { to: USER, messages: [text('こんにちは'), text('2通目')] },
      headers: { 'X-Line-Retry-Key': 'retry-1' },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ sentMessages: [{ id: '1' }] });
    expect(res.headers.get('x-line-request-id')).toBe('req-1');
    expect(res.headers.get('x-other')).toBeNull();

    const sent = lineApi.calls('POST', '/v2/bot/message/push')[0]!;
    expect(sent.host).toBe('api.line.me');
    expect(sent.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(sent.headers['x-line-retry-key']).toBe('retry-1');

    await flushWaitUntil();
    const [friend] = await testDb().select().from(friends).where(eq(friends.lineUserId, USER));
    expect(friend).toMatchObject({ displayName: '太郎', lineAccountId: account.id });
    const logs = await testDb().select().from(messagesLog);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ friendId: friend!.id, direction: 'outgoing', deliveryType: 'push', source: 'external', lineAccountId: account.id });
    const [chat] = await testDb().select().from(chats).where(eq(chats.friendId, friend!.id));
    expect(chat!.status).toBe('in_progress');
  });

  it('X-Line-Harness-Source: manual の push は source=manual。上流へはヘッダを渡さない', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineUserId: USER, lineAccountId: account.id });
    await call('POST', '/line-api/v2/bot/message/push', {
      bearer: account.channelAccessToken,
      json: { to: USER, messages: [text('返信')] },
      headers: { 'X-Line-Harness-Source': 'manual' },
    });
    await flushWaitUntil();
    expect(lineApi.last()!.headers['x-line-harness-source']).toBeUndefined();
    const [log] = await testDb().select().from(messagesLog).where(eq(messagesLog.friendId, friend.id));
    expect(log!.source).toBe('manual');
  });

  it.each([
    ['/v2/bot/message/push', 'bot', 'X-Line-Harness-Source must be manual'],
    ['/v2/bot/message/multicast', 'manual', 'X-Line-Harness-Source: manual is only supported for push messages'],
  ])('%s に Source=%s は 400', async (path, value, message) => {
    const account = await createLineAccount();
    const res = await call('POST', `/line-api${path}`, {
      bearer: account.channelAccessToken,
      json: { to: USER, messages: [text('x')] },
      headers: { 'X-Line-Harness-Source': value },
    });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ message });
    expect(lineApi.requests).toHaveLength(0);
  });

  it('harness キー: アカウントが複数で X-Line-Account-Id が無ければ 400、あればそのトークン（channel_id でも可）', async () => {
    await createLineAccount();
    const b = await createLineAccount();
    const staff = await createStaff();
    const missing = await call('GET', '/line-api/v2/bot/info', { bearer: staff.apiKey });
    expect(missing.status).toBe(400);
    expect(missing.json().message).toBe('Multiple LINE accounts registered — set the X-Line-Account-Id header');

    const unknown = await call('GET', '/line-api/v2/bot/info', { bearer: staff.apiKey, headers: { 'X-Line-Account-Id': 'nope' } });
    expect(unknown.status).toBe(400);
    expect(unknown.json().message).toBe('Unknown X-Line-Account-Id: nope');

    const res = await call('GET', '/line-api/v2/bot/info', { bearer: staff.apiKey, headers: { 'X-Line-Account-Id': b.channelId } });
    expect(res.status).toBe(200);
    expect(lineApi.last()!.headers.authorization).toBe(`Bearer ${b.channelAccessToken}`);
  });

  it('harness キーでアカウントが無ければ env のトークン、それも無ければ 400', async () => {
    const res = await call('GET', '/line-api/v2/bot/info?x=1', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    expect(lineApi.last()!.headers.authorization).toBe('Bearer test-env-channel-token');
    expect(lineApi.last()!.path).toBe('/v2/bot/info?x=1');

    setEnv({ LINE_CHANNEL_ACCESS_TOKEN: '' });
    const none = await call('GET', '/line-api/v2/bot/info', { bearer: FAKE_ENV_KEY });
    expect(none.status).toBe(400);
    expect(none.json()).toEqual({ message: 'No LINE account configured' });
  });

  it('Webhook の URL の変更は、harness キーなら owner だけ', async () => {
    const account = await createLineAccount();
    const admin = await createStaff({ role: 'admin' });
    const denied = await call('PUT', '/line-api/v2/bot/channel/webhook/endpoint', {
      bearer: admin.apiKey,
      json: { endpoint: 'https://evil.example/webhook' },
    });
    expect(denied.status).toBe(403);
    expect(denied.json()).toEqual({ message: 'この操作にはowner権限が必要です' });
    expect(lineApi.requests).toHaveLength(0);

    const owner = await createStaff({ role: 'owner' });
    const allowed = await call('PUT', '/line-api/v2/bot/channel/webhook/endpoint', { bearer: owner.apiKey, json: { endpoint: 'https://ok.example/webhook' } });
    expect(allowed.status).toBe(200);
    expect(lineApi.last()!.json()).toEqual({ endpoint: 'https://ok.example/webhook' });

    // チャネルトークンの持ち主は LINE を直接呼べるので、役割は問わない
    const byToken = await call('POST', '/line-api/v2/bot/channel/webhook/test', { bearer: account.channelAccessToken, json: {} });
    expect(byToken.status).toBe(200);
  });

  it('broadcast はそのアカウントの追従者（と NULL の古い行）に記録する。reply は記録しない', async () => {
    const account = await createLineAccount();
    const mine = await createFriend({ lineAccountId: account.id });
    const legacy = await createFriend({ lineAccountId: null });
    await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    await call('POST', '/line-api/v2/bot/message/broadcast', { bearer: account.channelAccessToken, json: { messages: [text('全員')] } });
    await call('POST', '/line-api/v2/bot/message/reply', { bearer: account.channelAccessToken, json: { replyToken: 'r', messages: [text('返')] } });
    await flushWaitUntil();
    const logs = await testDb().select().from(messagesLog);
    expect(logs.map((l) => l.friendId).sort()).toEqual([mine.id, legacy.id].sort());
    expect(logs.every((l) => l.deliveryType === null && l.content === '全員')).toBe(true);
  });

  it('LINE プランの残量が multicast の人数に足りなければ 429 で止め、通知を残す', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/message/quota', { json: { type: 'limited', value: 100 } });
    lineApi.on('GET', '/v2/bot/message/quota/consumption', { json: { totalUsage: 99 } });
    const to = [USER, `U${'b'.repeat(32)}`, USER];
    const res = await call('POST', '/line-api/v2/bot/message/multicast', { bearer: account.channelAccessToken, json: { to, messages: [text('x')] } });
    expect(res.status).toBe(429);
    expect(res.json()).toEqual({
      message: 'You have reached your monthly limit.',
      source: 'line-harness',
      reason: 'line-plan-quota-insufficient',
      quota: { limit: 100, consumption: 99, remaining: 1, audience: 2 },
    });
    expect(lineApi.calls('POST', '/v2/bot/message/multicast')).toHaveLength(0);
    await flushWaitUntil();
    const rows = await testDb().select().from(notifications);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ eventType: 'quota_alert', channel: 'dashboard', status: 'sent', lineAccountId: account.id });
    expect(JSON.parse(rows[0]!.metadata!).source).toBe('proxy-pre-send');
  });

  it('自前の月間上限があるあいだ narrowcast は 429 narrowcast-unrecordable', async () => {
    setEnv({ QUOTA_MONTHLY_MESSAGES_MAX: '1000' });
    const account = await createLineAccount();
    const res = await call('POST', '/line-api/v2/bot/message/narrowcast', { bearer: account.channelAccessToken, json: { messages: [text('x')] } });
    expect(res.status).toBe(429);
    expect(res.json()).toMatchObject({ source: 'line-harness', reason: 'narrowcast-unrecordable' });
  });

  it('自前の月間上限を見込みで超える broadcast は 429 monthly-messages-exceeded', async () => {
    setEnv({ QUOTA_MONTHLY_MESSAGES_MAX: '2' });
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id });
    await createFriend({ lineAccountId: account.id });
    const res = await call('POST', '/line-api/v2/bot/message/broadcast', {
      bearer: account.channelAccessToken,
      json: { messages: [text('1'), text('2')] },
    });
    expect(res.status).toBe(429);
    expect(res.json()).toEqual({ message: 'You have reached your monthly limit.', source: 'line-harness', reason: 'monthly-messages-exceeded' });
  });

  it('LINE が月間上限の 429 を返したら、応答はそのままで通知を残す', async () => {
    const account = await createLineAccount();
    lineApi.on('POST', '/v2/bot/message/broadcast', monthlyLimitReply());
    const res = await call('POST', '/line-api/v2/bot/message/broadcast', { bearer: account.channelAccessToken, json: { messages: [text('x')] } });
    expect(res.status).toBe(429);
    expect(res.json()).toEqual({ message: 'You have reached your monthly limit.' });
    await flushWaitUntil();
    const [row] = await testDb().select().from(notifications);
    expect(JSON.parse(row!.metadata!).source).toBe('proxy-upstream-429');
    expect(await testDb().select().from(messagesLog)).toHaveLength(0);
  });

  it('上限を超える本文は 413', async () => {
    const account = await createLineAccount();
    const res = await call('POST', '/line-api/v2/bot/message/push', {
      bearer: account.channelAccessToken,
      body: 'x'.repeat(1024 * 1024 + 1),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(413);
    expect(res.json()).toEqual({ message: 'Payload too large' });
  });

  it('上流に届かなければ 502', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/info', () => {
      throw new Error('network down');
    });
    const res = await call('GET', '/line-api/v2/bot/info', { bearer: account.channelAccessToken });
    expect(res.status).toBe(502);
    expect(res.json()).toEqual({ message: 'Upstream request failed' });
  });
});

describe('ALL /line-api-data/*', () => {
  it('コンテンツを api-data.line.me から取り、本文をそのまま返す。staff の役割でも使える', async () => {
    await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    lineApi.on('GET', '/v2/bot/message/123/content', new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }));
    const res = await call('GET', '/line-api-data/v2/bot/message/123/content', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await res.raw.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(lineApi.last()!.host).toBe('api-data.line.me');
  });

  it('リッチメニュー画像のアップロードはバイナリのまま転送する', async () => {
    const account = await createLineAccount();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]);
    const res = await call('POST', '/line-api-data/v2/bot/richmenu/richmenu-1/content', {
      bearer: account.channelAccessToken,
      body: bytes,
      headers: { 'content-type': 'image/png' },
    });
    expect(res.status).toBe(200);
    const sent = lineApi.last()!;
    expect(sent.host).toBe('api-data.line.me');
    expect(sent.headers['content-type']).toBe('image/png');
  });

  it('/line-api-data では送信のパスを通さない', async () => {
    const account = await createLineAccount();
    const res = await call('POST', '/line-api-data/v2/bot/message/push', { bearer: account.channelAccessToken, json: {} });
    expect(res.status).toBe(404);
  });
});
