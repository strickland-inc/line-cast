// LINE ログインと LIFF（/auth/line、/auth/oauth、/auth/callback、/api/liff/{config,profile,link,send-form-link}）。
import {
  affiliateLinks,
  affiliates,
  entryRoutes,
  friends,
  messagesLog,
  poolAccounts,
  refTracking,
  tags,
  friendTags,
  trackedLinks,
  trafficPools,
  users,
} from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount, createStaff, flushWaitUntil, lineApi, setEnv, testDb } from '../helpers';
import type { RecordedRequest } from '../helpers';
import { decodeOAuthState, encodeOAuthState, emptyOAuthState, signCrossAccountToken } from '../../src/server/liff';
import { stubExternal } from './_external';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const ENV_LOGIN = '1000000000';
const LINE_USER = 'U' + 'a'.repeat(32);

const now = '2026-11-26T10:00:00.000+09:00';

/** ID トークンの照会。token が `good:<sub>` のときだけ、指定のチャネルで通す */
function mockIdTokenVerify(channel = ENV_LOGIN, extra: Record<string, unknown> = {}) {
  lineApi.on('POST', '/oauth2/v2.1/verify', (req: RecordedRequest) => {
    const form = req.form();
    const token = form.get('id_token') ?? '';
    if (form.get('client_id') !== channel || !token.startsWith('good:')) return { status: 400, json: { error: 'invalid_request' } };
    return { json: { iss: 'https://access.line.me', sub: token.slice(5), aud: channel, exp: 9e9, iat: 1, ...extra } };
  });
}

function location(res: { headers: Headers }): string {
  return res.headers.get('location') ?? '';
}

describe('GET /auth/line', () => {
  it('PC には LIFF の URL の QR を Worker の中の /api/qr で出す', async () => {
    const res = await call('GET', '/auth/line?ref=spring&utm_source=x', { headers: { 'user-agent': DESKTOP } });
    expect(res.status).toBe(200);
    const src = res.text.match(/<img src="([^"]+)"/)![1]!.replaceAll('&amp;', '&');
    expect(src.startsWith('/api/qr?size=240x240&data=')).toBe(true);
    const target = decodeURIComponent(src.split('data=')[1]!);
    expect(target).toBe('https://liff.line.me/0000000000-test?liffId=0000000000-test&ref=spring&utm_source=x');
    expect(res.text).not.toContain('qrserver');
  });

  it('スマートフォンで ref があれば /r/<ref> へ、ref 以外のクエリを付けて送る', async () => {
    const res = await call('GET', '/auth/line?ref=spring&form=F1&gclid=G', { headers: { 'user-agent': IPHONE } });
    expect(res.status).toBe(302);
    expect(location(res)).toBe('/r/spring?form=F1&gclid=G');
  });

  it('スマートフォンで ref が無ければ LIFF へ直接', async () => {
    const res = await call('GET', '/auth/line?form=F1', { headers: { 'user-agent': ANDROID } });
    expect(location(res)).toBe('https://liff.line.me/0000000000-test?liffId=0000000000-test&form=F1');
  });

  it('account と uid のあるリンクは、署名つきの state で LINE ログインへ', async () => {
    const account = await createLineAccount({ channelId: '2000009999', loginChannelId: '3000000001', liffId: '3000000001-abc' });
    const res = await call('GET', `/auth/line?account=${account.channelId}&uid=U-1&ref=xh:secret`, { headers: { 'user-agent': IPHONE } });
    expect(res.status).toBe(302);
    const url = new URL(location(res));
    expect(url.origin + url.pathname).toBe('https://access.line.me/oauth2/v2.1/authorize');
    expect(url.searchParams.get('client_id')).toBe('3000000001');
    expect(url.searchParams.get('redirect_uri')).toBe('https://linecast.test/auth/callback');
    expect(url.searchParams.get('bot_prompt')).toBe('aggressive');
    const state = await decodeOAuthState(url.searchParams.get('state')!);
    expect(state).toMatchObject({ account: account.channelId, uid: 'U-1', ref: 'xh:secret' });
  });

  it('xh: の ref は QR の URL に載せない', async () => {
    const res = await call('GET', '/auth/line?ref=xh:secret', { headers: { 'user-agent': DESKTOP } });
    const src = res.text.match(/<img src="([^"]+)"/)![1]!.replaceAll('&amp;', '&');
    expect(decodeURIComponent(src.split('data=')[1]!)).not.toContain('secret');
  });

  it('プールのアカウントで LIFF を決め、全部止まっていれば 503', async () => {
    const a = await createLineAccount({ liffId: '4000000001-pool' });
    await testDb().insert(trafficPools).values({ id: 'p1', slug: 'camp', name: 'camp', activeAccountId: a.id, isActive: 1, createdAt: now, updatedAt: now });
    await testDb().insert(poolAccounts).values({ id: 'pa1', poolId: 'p1', lineAccountId: a.id, isActive: 1 });
    const ok = await call('GET', '/auth/line?pool=camp', { headers: { 'user-agent': ANDROID } });
    expect(location(ok)).toContain('https://liff.line.me/4000000001-pool');
    await testDb().update(poolAccounts).set({ isActive: 0 });
    const off = await call('GET', '/auth/line?pool=camp', { headers: { 'user-agent': ANDROID } });
    expect(off.status).toBe(503);
    expect(off.text).toBe('このリンクは現在利用できません。しばらくしてからお試しください。');
  });

  it('LINE ログインか LIFF が未設定なら 503 の案内', async () => {
    setEnv({ LIFF_URL: '' });
    const res = await call('GET', '/auth/line', { headers: { 'user-agent': DESKTOP } });
    expect(res.status).toBe(503);
    expect(res.text).toContain('LINE ログインが未設定です');
  });
});

describe('GET /auth/oauth', () => {
  it('端末を見ずに LINE ログインへ。liff.state の中のクエリも読む', async () => {
    const res = await call('GET', `/auth/oauth?liff.state=${encodeURIComponent('/?ref=from-state&form=F2')}`, { headers: { 'user-agent': DESKTOP } });
    expect(res.status).toBe(302);
    const url = new URL(location(res));
    expect(url.searchParams.get('client_id')).toBe(ENV_LOGIN);
    expect(await decodeOAuthState(url.searchParams.get('state')!)).toMatchObject({ ref: 'from-state', form: 'F2' });
  });

  it('ログインのチャネルが無ければ 503', async () => {
    setEnv({ LINE_LOGIN_CHANNEL_ID: '' });
    const res = await call('GET', '/auth/oauth');
    expect(res.status).toBe(503);
  });
});

describe('GET /auth/callback', () => {
  let bot: Awaited<ReturnType<typeof createLineAccount>>;

  beforeEach(async () => {
    bot = await createLineAccount({ channelId: '2000000500', loginChannelId: ENV_LOGIN });
    lineApi.on('POST', '/oauth2/v2.1/token', (req) =>
      req.form().get('code') === 'CODE' ? { json: { access_token: 'AT', id_token: `good:${LINE_USER}`, token_type: 'Bearer' } } : { status: 400, json: {} },
    );
    mockIdTokenVerify(ENV_LOGIN, { email: 'new@example.test' });
    lineApi.on('GET', '/v2/profile', { json: { userId: LINE_USER, displayName: 'Hanako', pictureUrl: 'https://img.test/h.png' } });
    lineApi.on('GET', '/v2/bot/info', { json: { basicId: '@bot', displayName: 'Bot' } });
  });

  async function stateFor(values: Partial<ReturnType<typeof emptyOAuthState>>): Promise<string> {
    return encodeURIComponent(await encodeOAuthState({ ...emptyOAuthState(), ...values }));
  }

  it('友だちを作り、ref の流入・タグ・users を結び、bot のトークへ 302', async () => {
    const tagId = crypto.randomUUID();
    await testDb().insert(tags).values({ id: tagId, name: 'spring-tag' });
    await testDb().insert(entryRoutes).values({ id: 'er1', refCode: 'spring', name: 'Spring', tagId });
    const res = await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ ref: 'spring', gclid: 'G1', utmSource: 'ads' })}`, {
      headers: { 'user-agent': IPHONE, 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(res.status).toBe(302);
    expect(location(res)).toBe('https://line.me/R/ti/p/@bot');

    const [friend] = await testDb().select().from(friends).where(eq(friends.lineUserId, LINE_USER));
    expect(friend).toMatchObject({ displayName: 'Hanako', refCode: 'spring', lastRefCode: 'spring', isFollowing: 1 });
    expect(JSON.parse(friend!.metadata)).toMatchObject({ gclid: 'G1', utm_source: 'ads' });
    const [user] = await testDb().select().from(users).where(eq(users.id, friend!.userId!));
    expect(user?.email).toBe('new@example.test');
    const [tracking] = await testDb().select().from(refTracking);
    expect(tracking).toMatchObject({ refCode: 'spring', entryRouteId: 'er1', gclid: 'G1', userAgent: IPHONE, ipAddress: '203.0.113.9' });
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend!.id))).toHaveLength(1);
    // トークンの交換は、使ったログインのチャネルと Worker の callback の URL で
    const token = lineApi.calls('POST', '/oauth2/v2.1/token')[0]!.form();
    expect(token.get('redirect_uri')).toBe('https://linecast.test/auth/callback');
    expect(token.get('client_secret')).toBe('test-login-secret');
    expect(bot.id).toBeTruthy();
  });

  it('署名の合わない state は空として扱い、ref を記録しない', async () => {
    const forged = btoa(JSON.stringify({ ref: 'spring', uid: 'victim' }));
    const res = await call('GET', `/auth/callback?code=CODE&state=${encodeURIComponent(forged)}`);
    expect(res.status).toBe(302);
    expect(await testDb().select().from(refTracking)).toHaveLength(0);
    const [friend] = await testDb().select().from(friends);
    expect(friend?.refCode).toBeNull();
  });

  it('期限の切れた state も空として扱う', async () => {
    const old = await encodeOAuthState({ ...emptyOAuthState(), ref: 'late' }, Math.floor(Date.now() / 1000) - 3600);
    await call('GET', `/auth/callback?code=CODE&state=${encodeURIComponent(old)}`);
    expect(await testDb().select().from(refTracking)).toHaveLength(0);
  });

  it('state の uid は users に有るときだけ結ぶ', async () => {
    await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ uid: 'no-such-user' })}`);
    const [friend] = await testDb().select().from(friends);
    expect(friend?.userId).not.toBe('no-such-user');

    await testDb().update(friends).set({ userId: null });
    await testDb().insert(users).values({ id: 'real-user', email: null });
    await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ uid: 'real-user' })}`);
    const [again] = await testDb().select().from(friends);
    expect(again?.userId).toBe('real-user');
  });

  it('安全な redirect があればそこへ、危ない値は無視する', async () => {
    const safe = await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ redirect: 'https://lp.example.test/thanks' })}`);
    expect(location(safe)).toBe('https://lp.example.test/thanks');
    const bad = await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ redirect: 'javascript:alert(1)' })}`);
    expect(location(bad)).toBe('https://line.me/R/ti/p/@bot');
  });

  it('フォームの案内を push して messages_log に残す', async () => {
    await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ form: 'FORM1' })}`);
    const push = lineApi.calls('POST', '/v2/bot/message/push')[0]!.json();
    expect(JSON.stringify(push.messages)).toContain('https://liff.line.me/0000000000-test?page=form&id=FORM1');
    const logs = await testDb().select().from(messagesLog).where(eq(messagesLog.source, 'form_link'));
    expect(logs).toHaveLength(1);
  });

  it('アフィリエイトのリンクから来た新しい友だちは、アフィリエイター本人に通知する', async () => {
    const owner = await createFriend({ lineUserId: 'U' + 'b'.repeat(32) });
    await testDb().insert(affiliates).values({ id: 'af1', name: 'A', code: 'AFF1', friendId: owner.id });
    await testDb().insert(affiliateLinks).values({ id: 'al1', affiliateId: 'af1', refCode: 'aff-ref', createdAt: now });
    await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ ref: 'aff-ref' })}`);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push').map((r) => r.json());
    expect(pushes.some((p) => p.to === owner.lineUserId && JSON.stringify(p.messages).includes('紹介リンクから友だち追加'))).toBe(true);
  });

  it('error か code が無ければ 200 のエラー画面', async () => {
    const res = await call('GET', '/auth/callback?error=access_denied');
    expect(res.status).toBe(200);
    expect(res.text).toContain('access_denied');
  });

  it('トークンの交換に失敗したら 200 のエラー画面', async () => {
    const res = await call('GET', '/auth/callback?code=WRONG');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Token exchange failed');
  });

  it('IG Harness へ link-line を送る（外部は stub）', async () => {
    setEnv({ IG_HARNESS_URL: 'https://ig.example.test', IG_HARNESS_LINK_SECRET: 'link-secret' });
    const external = stubExternal();
    await call('GET', `/auth/callback?code=CODE&state=${await stateFor({ ig: 'IGSID1', iga: 'acct', igan: '@shop' })}`);
    await flushWaitUntil();
    const [friend] = await testDb().select().from(friends);
    expect(friend?.igIgsid).toBe('IGSID1');
    expect(JSON.parse(friend!.metadata)).toMatchObject({ ig_account_id: 'acct', ig_account_username: 'shop' });
    expect(external[0]).toMatchObject({ url: 'https://ig.example.test/api/followers/link-line' });
    expect(external[0]!.headers['x-line-harness-link-secret']).toBe('link-secret');
  });
});

describe('GET /api/liff/config', () => {
  it('liffId のアカウントの basicId と名前', async () => {
    const account = await createLineAccount({ liffId: '5000000001-cfg', name: 'Shop' });
    lineApi.on('GET', '/v2/bot/info', { json: { basicId: '@shop' } });
    const res = await call('GET', '/api/liff/config?liffId=5000000001-cfg');
    expect(res.json()).toEqual({ success: true, data: { botBasicId: '@shop', accountName: 'Shop', accountId: account.id } });
  });

  it('見つからなければ Default', async () => {
    const res = await call('GET', '/api/liff/config?liffId=none');
    expect(res.json().data).toMatchObject({ accountName: 'Default', accountId: 'default' });
  });

  it('liffId が無ければ 400', async () => {
    const res = await call('GET', '/api/liff/config');
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'liffId is required' });
  });
});

describe('POST /api/liff/profile', () => {
  it('ID トークンの持ち主の友だち', async () => {
    mockIdTokenVerify();
    const friend = await createFriend({ lineUserId: LINE_USER, displayName: 'Taro' });
    const res = await call('POST', '/api/liff/profile', { bearer: `good:${LINE_USER}` });
    expect(res.json()).toEqual({ success: true, data: { id: friend.id, displayName: 'Taro', isFollowing: true, userId: null } });
  });

  it('トークンが無いか通らなければ 401', async () => {
    mockIdTokenVerify();
    expect((await call('POST', '/api/liff/profile')).status).toBe(401);
    expect((await call('POST', '/api/liff/profile', { bearer: 'bad' })).json()).toEqual({ success: false, error: 'Unauthorized' });
  });

  it('友だちが居なければ 404', async () => {
    mockIdTokenVerify();
    const res = await call('POST', '/api/liff/profile', { bearer: `good:${LINE_USER}` });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/liff/link', () => {
  it('users を作って結び、ref の流入を残す', async () => {
    mockIdTokenVerify(ENV_LOGIN, { email: 'link@example.test' });
    const friend = await createFriend({ lineUserId: LINE_USER });
    const res = await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}`, ref: 'campaign' } });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.alreadyLinked).toBe(false);
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(row).toMatchObject({ userId: data.userId, refCode: 'campaign' });
    expect(await testDb().select().from(refTracking)).toHaveLength(1);

    const again = await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}` } });
    expect(again.json().data).toEqual({ userId: data.userId, alreadyLinked: true });
  });

  it('アカウントの login チャネルで通れば、そのアカウントの行を引く', async () => {
    const account = await createLineAccount({ loginChannelId: '6000000001' });
    mockIdTokenVerify('6000000001');
    await createFriend({ lineUserId: LINE_USER });
    // 計測リンクの ref で every-click のタグを付ける
    const tagId = crypto.randomUUID();
    await testDb().insert(tags).values({ id: tagId, name: 'tl-tag' });
    await testDb().insert(trackedLinks).values({ id: 'tl-1', name: 'TL', originalUrl: 'https://example.test', tagId, lineAccountId: account.id });
    const res = await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}`, ref: 'tl-1' } });
    expect(res.status).toBe(200);
    expect(await testDb().select().from(friendTags)).toHaveLength(1);
  });

  it('crossAccountToken は宛先のアカウントが合えば結び直し、合わなければ 400', async () => {
    const account = await createLineAccount({ loginChannelId: '6000000002' });
    mockIdTokenVerify('6000000002');
    await createFriend({ lineUserId: LINE_USER, userId: null });
    await testDb().insert(users).values({ id: 'shared-user' });
    const wrong = await signCrossAccountToken({ userId: 'shared-user', targetAccountId: 'other-account' });
    const bad = await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}`, crossAccountToken: wrong } });
    expect(bad.json()).toEqual({ success: false, error: 'Invalid cross-account token' });

    const right = await signCrossAccountToken({ userId: 'shared-user', targetAccountId: account.id });
    const ok = await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}`, crossAccountToken: right } });
    expect(ok.json().data).toEqual({ userId: 'shared-user', alreadyLinked: true });
  });

  it('idToken が無ければ 400、通らなければ 401、友だちが居なければ 404', async () => {
    mockIdTokenVerify();
    expect((await call('POST', '/api/liff/link', { json: {} })).json()).toEqual({ success: false, error: 'idToken is required' });
    expect((await call('POST', '/api/liff/link', { json: { idToken: 'bad' } })).json()).toEqual({ success: false, error: 'Invalid ID token' });
    expect((await call('POST', '/api/liff/link', { json: { idToken: `good:${LINE_USER}` } })).status).toBe(404);
  });
});

describe('POST /api/liff/send-form-link', () => {
  it('本人ならフォームの案内を送る', async () => {
    mockIdTokenVerify();
    await createFriend({ lineUserId: LINE_USER });
    const res = await call('POST', '/api/liff/send-form-link', { json: { lineUserId: LINE_USER, formId: 'F9', idToken: `good:${LINE_USER}`, ref: 'xh:tok' } });
    expect(res.json()).toEqual({ success: true });
    const body = lineApi.calls('POST', '/v2/bot/message/push')[0]!.json();
    expect(body.to).toBe(LINE_USER);
    expect(JSON.stringify(body)).toContain('page=form&id=F9');
    expect(JSON.stringify(body)).not.toContain('xh%3Atok');
  });

  it('入力の誤りは 400、idToken が無ければ 401、別人なら 403', async () => {
    mockIdTokenVerify();
    expect((await call('POST', '/api/liff/send-form-link', { json: { formId: 'F' } })).json()).toEqual({ success: false, error: 'lineUserId and formId required' });
    expect((await call('POST', '/api/liff/send-form-link', { json: { lineUserId: LINE_USER, formId: 'F' } })).json()).toEqual({ success: false, error: 'idToken required' });
    const mismatch = await call('POST', '/api/liff/send-form-link', { json: { lineUserId: LINE_USER, formId: 'F', idToken: 'good:Uother' } });
    expect(mismatch.status).toBe(403);
    expect(mismatch.json().error).toBe('Token mismatch');
    expect((await call('POST', '/api/liff/send-form-link', { json: { lineUserId: LINE_USER, formId: 'F', idToken: 'bad' } })).status).toBe(401);
  });
});

describe('/api/analytics と /api/links/wrap', () => {
  let staff: Awaited<ReturnType<typeof createStaff>>;
  beforeEach(async () => {
    staff = await createStaff();
  });

  it('ref-summary は friends を起点に数える', async () => {
    await testDb().insert(entryRoutes).values({ id: 'er-a', refCode: 'a', name: 'Route A' });
    const f1 = await createFriend({ refCode: 'a' });
    await createFriend({ refCode: 'unregistered' });
    await createFriend();
    await testDb().insert(refTracking).values([
      { id: 'rt1', refCode: 'a', friendId: f1.id },
      { id: 'rt2', refCode: 'a', friendId: f1.id },
    ]);
    const res = await call('GET', '/api/analytics/ref-summary', { bearer: staff.apiKey });
    const data = res.json().data;
    expect(data).toMatchObject({ totalFriends: 3, friendsWithRef: 2, friendsWithoutRef: 1 });
    expect(data.routes.find((r: { refCode: string }) => r.refCode === 'a')).toMatchObject({ name: 'Route A', friendCount: 1, clickCount: 2 });
    expect(data.routes.find((r: { refCode: string }) => r.refCode === 'unregistered')).toMatchObject({ name: null });
  });

  it('ref の詳細は未登録でも 404 にしない', async () => {
    const f = await createFriend({ refCode: 'zz', displayName: 'Z' });
    const res = await call('GET', '/api/analytics/ref/zz', { bearer: staff.apiKey });
    expect(res.json().data).toEqual({ refCode: 'zz', name: null, friends: [{ id: f.id, displayName: 'Z', trackedAt: null }] });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/analytics/ref-summary')).status).toBe(401);
    expect((await call('POST', '/api/links/wrap', { json: { url: 'https://x.test' } })).status).toBe(401);
  });

  it('wrap は LIFF_URL で包み、url が無ければ 400', async () => {
    const res = await call('POST', '/api/links/wrap', { bearer: staff.apiKey, json: { url: 'https://lp.test/a?b=1', ref: 'r1' } });
    expect(res.json()).toEqual({ success: true, data: { url: 'https://liff.line.me/0000000000-test?redirect=https%3A%2F%2Flp.test%2Fa%3Fb%3D1&ref=r1' } });
    const bad = await call('POST', '/api/links/wrap', { bearer: staff.apiKey, json: {} });
    expect(bad.json()).toEqual({ success: false, error: 'url is required' });
  });
});
