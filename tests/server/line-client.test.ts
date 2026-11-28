import { describe, expect, it } from 'vite-plus/test';
import {
  LineApiError,
  LineClient,
  LineMonthlyLimitError,
  computeLineSignature,
  isLineMonthlyLimit429,
  issueChannelAccessToken,
  verifyAccessToken,
  verifyIdToken,
  verifyIdTokenForChannels,
  verifyLineSignature,
} from '../../src/server/line';
import { lineApi, monthlyLimitReply } from '../helpers';

const text = [{ type: 'text' as const, text: 'hi' }];

describe('LineClient', () => {
  it('push は Bearer と JSON を api.line.me に送る', async () => {
    const client = new LineClient('token-a');
    const result = await client.push('Uabc', text);
    const req = lineApi.last()!;
    expect(req.host).toBe('api.line.me');
    expect(req.pathname).toBe('/v2/bot/message/push');
    expect(req.headers.authorization).toBe('Bearer token-a');
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.json()).toEqual({ to: 'Uabc', messages: text });
    expect(req.headers['x-line-retry-key']).toBeUndefined();
    expect(result.requestId).toMatch(/^test-request-/);
  });

  it.each([
    ['push', (c: LineClient) => c.push('Uabc', text, { retryKey: 'rk-1' }), '/v2/bot/message/push'],
    ['multicast', (c: LineClient) => c.multicast(['U1'], text, { retryKey: 'rk-1' }), '/v2/bot/message/multicast'],
    ['broadcast', (c: LineClient) => c.broadcast(text, { retryKey: 'rk-1' }), '/v2/bot/message/broadcast'],
    ['narrowcast', (c: LineClient) => c.narrowcast(text, {}, { retryKey: 'rk-1' }), '/v2/bot/message/narrowcast'],
  ])('%s は X-Line-Retry-Key を付けられる', async (_name, send, path) => {
    await send(new LineClient('t'));
    const req = lineApi.calls('POST', path)[0]!;
    expect(req.headers['x-line-retry-key']).toBe('rk-1');
  });

  it('再送の鍵つきの 409 は受け付け済みとして成功を返す', async () => {
    lineApi.on('POST', '/v2/bot/message/push', { status: 409, json: { message: 'dup' }, headers: { 'x-line-accepted-request-id': 'acc-1' } });
    const result = await new LineClient('t').push('U1', text, { retryKey: 'rk' });
    expect(result.retryAccepted).toBe(true);
    expect(result.acceptedRequestId).toBe('acc-1');
  });

  it('鍵の無い 409 は LineApiError', async () => {
    lineApi.on('POST', '/v2/bot/message/push', { status: 409, json: { message: 'conflict' } });
    await expect(new LineClient('t').push('U1', text)).rejects.toBeInstanceOf(LineApiError);
  });

  it('月間上限の 429 は LineMonthlyLimitError（line-plan-quota-insufficient）', async () => {
    lineApi.on('POST', '/v2/bot/message/multicast', monthlyLimitReply());
    const err = await new LineClient('t').multicast(['U1'], text).catch((e) => e);
    expect(err).toBeInstanceOf(LineMonthlyLimitError);
    expect(err).toBeInstanceOf(LineApiError);
    expect(err.status).toBe(429);
    expect(err.reason).toBe('line-plan-quota-insufficient');
    expect(isLineMonthlyLimit429(err)).toBe(true);
  });

  it('レート制限の 429（文言が違う）は月間上限として扱わない', async () => {
    lineApi.on('POST', '/v2/bot/message/push', { status: 429, json: { message: 'The API rate limit has been exceeded. Try again later.' } });
    const err = await new LineClient('t').push('U1', text).catch((e) => e);
    expect(err).toBeInstanceOf(LineApiError);
    expect(err).not.toBeInstanceOf(LineMonthlyLimitError);
    expect(isLineMonthlyLimit429(err)).toBe(false);
  });

  it('本文の無い 200 は data が undefined', async () => {
    lineApi.on('POST', '/v2/bot/message/reply', { status: 200 });
    const result = await new LineClient('t').reply('rt', text);
    expect(result.body).toBeUndefined();
  });

  it('プロフィール、bot 情報、上限と消費を読む', async () => {
    lineApi
      .on('GET', '/v2/bot/profile/U%2F1', { json: { userId: 'U/1', displayName: 'A' } })
      .on('GET', '/v2/bot/info', { json: { userId: 'Ubot', basicId: '@x', displayName: 'Bot', chatMode: 'bot', markAsReadMode: 'auto' } })
      .on('GET', '/v2/bot/message/quota', { json: { type: 'limited', value: 200 } })
      .on('GET', '/v2/bot/message/quota/consumption', { json: { totalUsage: 150 } });
    const client = new LineClient('t');
    expect((await client.getProfile('U/1')).displayName).toBe('A');
    expect((await client.getBotInfo()).basicId).toBe('@x');
    expect(await client.getMessageQuota()).toEqual({ type: 'limited', value: 200 });
    expect(await client.getMessageQuotaConsumption()).toEqual({ totalUsage: 150 });
  });

  it('リッチメニューの画像は api-data.line.me。上げると下ろす', async () => {
    lineApi.on('GET', '/v2/bot/richmenu/rm-1/content', new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }));
    const client = new LineClient('t');
    await client.uploadRichMenuImage('rm-1', new Uint8Array([9, 9]), 'image/jpeg');
    const upload = lineApi.calls('POST', '/v2/bot/richmenu/rm-1/content')[0]!;
    expect(upload.host).toBe('api-data.line.me');
    expect(upload.headers['content-type']).toBe('image/jpeg');
    const res = await client.downloadRichMenuImage('rm-1');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(lineApi.last()!.host).toBe('api-data.line.me');
  });

  it('リッチメニューの作成、ユーザーへの紐付けと解除、エイリアス', async () => {
    lineApi.on('POST', '/v2/bot/richmenu', { json: { richMenuId: 'rm-new' } });
    const client = new LineClient('t');
    const menu = { size: { width: 2500, height: 843 }, selected: false, name: 'm', chatBarText: 'menu', areas: [] };
    expect(await client.createRichMenu(menu)).toEqual({ richMenuId: 'rm-new' });
    await client.linkRichMenuToUser('U1', 'rm-new');
    await client.unlinkRichMenuFromUser('U1');
    await client.createRichMenuAlias('alias-a', 'rm-new');
    await client.deleteRichMenuAlias('alias-a');
    await client.setDefaultRichMenu('rm-new');
    await client.deleteRichMenu('rm-new');
    expect(lineApi.requests.map((r) => `${r.method} ${r.pathname}`)).toEqual([
      'POST /v2/bot/richmenu',
      'POST /v2/bot/user/U1/richmenu/rm-new',
      'DELETE /v2/bot/user/U1/richmenu',
      'POST /v2/bot/richmenu/alias',
      'DELETE /v2/bot/richmenu/alias/alias-a',
      'POST /v2/bot/user/all/richmenu/rm-new',
      'DELETE /v2/bot/richmenu/rm-new',
    ]);
  });

  it('既定のリッチメニューが無い（404）なら null', async () => {
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { status: 404, json: { message: 'no default' } });
    expect(await new LineClient('t').getDefaultRichMenuId()).toBeNull();
  });

  it('受け取ったメッセージの中身は api-data.line.me', async () => {
    lineApi.on('GET', '/v2/bot/message/m1/content', new Response('bin'));
    const res = await new LineClient('t').getMessageContent('m1');
    expect(await res.text()).toBe('bin');
    expect(lineApi.last()!.host).toBe('api-data.line.me');
  });
});

describe('LINE ログインとトークン', () => {
  it('ID トークンの検証は id_token と client_id をフォームで送る', async () => {
    lineApi.on('POST', '/oauth2/v2.1/verify', { json: { sub: 'U1', aud: '1000', iss: 'https://access.line.me', exp: 1, iat: 0 } });
    const verified = await verifyIdToken('idt', '1000');
    expect(verified?.sub).toBe('U1');
    const form = lineApi.last()!.form();
    expect(form.get('id_token')).toBe('idt');
    expect(form.get('client_id')).toBe('1000');
  });

  it('ID トークンが通らなければ null。候補のチャネルを順に試す', async () => {
    lineApi.on('POST', '/oauth2/v2.1/verify', (req) =>
      req.form().get('client_id') === '2000' ? { json: { sub: 'U2' } } : { status: 400, json: { error: 'invalid_request' } },
    );
    expect(await verifyIdToken('idt', '1000')).toBeNull();
    expect((await verifyIdTokenForChannels('idt', ['1000', '2000', '1000']))?.sub).toBe('U2');
    expect(lineApi.calls('POST', '/oauth2/v2.1/verify')).toHaveLength(3);
  });

  it('アクセストークンの検証は GET の query', async () => {
    lineApi.on('GET', '/oauth2/v2.1/verify', { json: { scope: 'profile', client_id: '1000', expires_in: 100 } });
    expect((await verifyAccessToken('a b'))?.client_id).toBe('1000');
    expect(lineApi.last()!.path).toBe('/oauth2/v2.1/verify?access_token=a%20b');
  });

  it('チャネルアクセストークンの発行は client_credentials', async () => {
    lineApi.on('POST', '/v2/oauth/accessToken', { json: { access_token: 'new', expires_in: 2592000, token_type: 'Bearer' } });
    expect((await issueChannelAccessToken('ch', 'sec')).access_token).toBe('new');
    const form = lineApi.last()!.form();
    expect(Object.fromEntries(form)).toEqual({ grant_type: 'client_credentials', client_id: 'ch', client_secret: 'sec' });
  });

  it('発行に失敗したら LineApiError', async () => {
    lineApi.on('POST', '/v2/oauth/accessToken', { status: 400, json: { error: 'invalid_client' } });
    await expect(issueChannelAccessToken('ch', 'bad')).rejects.toBeInstanceOf(LineApiError);
  });

  it('LINE 以外のホストへの fetch は止まる', async () => {
    await expect(fetch('https://example.com/')).rejects.toThrow(/network access blocked/);
  });
});

describe('webhook の署名', () => {
  const fixtureChannelSecret = 'channel-secret';
  const body = '{"destination":"U0","events":[]}';

  it('HMAC-SHA256 の base64 と合えば true', async () => {
    const signature = await computeLineSignature(fixtureChannelSecret, body);
    expect(signature).toHaveLength(44);
    expect(await verifyLineSignature(fixtureChannelSecret, body, signature)).toBe(true);
  });

  it('本文、鍵、署名のどれかが違えば false。空と null も false', async () => {
    const signature = await computeLineSignature(fixtureChannelSecret, body);
    expect(await verifyLineSignature(fixtureChannelSecret, `${body} `, signature)).toBe(false);
    expect(await verifyLineSignature('other', body, signature)).toBe(false);
    expect(await verifyLineSignature(fixtureChannelSecret, body, `${signature.slice(0, -2)}AA`)).toBe(false);
    expect(await verifyLineSignature(fixtureChannelSecret, body, signature.slice(0, 10))).toBe(false);
    expect(await verifyLineSignature(fixtureChannelSecret, body, '')).toBe(false);
    expect(await verifyLineSignature(fixtureChannelSecret, body, null)).toBe(false);
    expect(await verifyLineSignature('', body, signature)).toBe(false);
  });

  it('既知の値と一致する（LINE の仕様の計算）', async () => {
    // node:crypto で計算した値: createHmac('sha256','channel-secret').update(body).digest('base64')
    const { createHmac } = await import('node:crypto');
    expect(await computeLineSignature(fixtureChannelSecret, body)).toBe(createHmac('sha256', fixtureChannelSecret).update(body).digest('base64'));
  });
});
