import { accountSettings, autoReplies, chats, engagementEvents, entryRoutes, friends, messageTemplates, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { inboundTiming } from '../../src/server/inbound';
import { computeLineSignature } from '../../src/server/line/signature';
import { createScenario, createStep } from '../core/fixtures';
import { call, createFriend, createLineAccount, flushWaitUntil, lineApi, testDb, testImages } from '../helpers';
import { TEST_ENV_DEFAULTS } from '../helpers/env';

type Account = Awaited<ReturnType<typeof createLineAccount>>;

let eventSeq = 0;

function base(userId: string) {
  eventSeq += 1;
  return {
    timestamp: Date.now(),
    source: { type: 'user', userId },
    webhookEventId: `01TESTEVENT${String(eventSeq).padStart(15, '0')}`,
    deliveryContext: { isRedelivery: false },
    mode: 'active',
  };
}

const textEvent = (userId: string, text: string) => ({
  ...base(userId),
  type: 'message',
  replyToken: `reply-${eventSeq}`,
  message: { type: 'text', id: `m${eventSeq}`, text },
});

/** 署名つきで /webhook を呼ぶ。secret を省くと env の LINE_CHANNEL_SECRET */
async function post(body: unknown, secret = TEST_ENV_DEFAULTS.LINE_CHANNEL_SECRET!) {
  const raw = JSON.stringify(body);
  const res = await call('POST', '/webhook', {
    body: raw,
    headers: { 'content-type': 'application/json', 'x-line-signature': await computeLineSignature(secret, raw) },
  });
  await flushWaitUntil();
  return res;
}

/** bot の userId を、トークンから決まる値で返す */
function mockBotInfo(accounts: Account[]) {
  lineApi.on('GET', '/v2/bot/info', (req) => {
    const account = accounts.find((a) => req.headers.authorization === `Bearer ${a.channelAccessToken}`);
    return account ? { json: { userId: `Ubot-${account.id}`, basicId: '@x', displayName: account.name } } : { status: 401, json: {} };
  });
}

async function logsOf(friendId: string) {
  return testDb().select().from(messagesLog).where(eq(messagesLog.friendId, friendId));
}

async function friendByLineUserId(lineUserId: string) {
  const [row] = await testDb().select().from(friends).where(eq(friends.lineUserId, lineUserId));
  return row;
}

beforeEach(() => {
  inboundTiming.refCodeRetryDelayMs = 0;
});
afterEach(() => {
  inboundTiming.refCodeRetryDelayMs = 200;
});

describe('POST /webhook の受付', () => {
  it('署名が無ければ 401 で、何も処理しない', async () => {
    const res = await call('POST', '/webhook', { json: { destination: 'x', events: [textEvent('U1', 'hi')] } });
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ status: 'invalid_signature' });
    await flushWaitUntil();
    expect(await testDb().select().from(friends)).toHaveLength(0);
  });

  it('署名が合わなければ 401', async () => {
    const res = await post({ destination: 'x', events: [textEvent('U1', 'hi')] }, 'wrong-secret');
    expect(res.status).toBe(401);
    expect(await testDb().select().from(friends)).toHaveLength(0);
  });

  it('Content-Length が 1 MiB を超えれば 413', async () => {
    const res = await call('POST', '/webhook', {
      body: '{}',
      headers: { 'content-length': String(1024 * 1024 + 1), 'x-line-signature': 'a'.repeat(43) + '=' },
    });
    expect(res.status).toBe(413);
    expect(res.json()).toEqual({ status: 'too_large' });
  });

  it('本文が JSON でなければ 400', async () => {
    const raw = 'not json';
    const res = await call('POST', '/webhook', {
      body: raw,
      headers: { 'x-line-signature': await computeLineSignature(TEST_ENV_DEFAULTS.LINE_CHANNEL_SECRET!, raw) },
    });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ status: 'invalid_body' });
  });

  it('destination のアカウントで確かめる。別のアカウントのシークレットで署名した要求は 401', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    mockBotInfo([a, b]);
    const res = await post({ destination: `Ubot-${a.id}`, events: [textEvent('U1', 'hi')] }, b.channelSecret);
    expect(res.status).toBe(401);
    expect(await testDb().select().from(friends)).toHaveLength(0);
  });

  it('destination からアカウントを決め、bot の userId を覚え、次からは LINE に聞かない', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    mockBotInfo([a, b]);
    const res = await post({ destination: `Ubot-${b.id}`, events: [textEvent('Uaaa', 'hello')] }, b.channelSecret);
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    const friend = await friendByLineUserId('Uaaa');
    expect(friend!.lineAccountId).toBe(b.id);
    const [incoming] = await logsOf(friend!.id);
    expect(incoming).toMatchObject({ direction: 'incoming', messageType: 'text', content: 'hello', source: 'user', lineAccountId: b.id });

    const cached = await testDb().select().from(accountSettings).where(eq(accountSettings.key, 'bot_user_id'));
    expect(cached.map((r) => JSON.parse(r.value)).sort()).toEqual([`Ubot-${a.id}`, `Ubot-${b.id}`].sort());

    lineApi.reset();
    await post({ destination: `Ubot-${b.id}`, events: [textEvent('Uaaa', 'again')] }, b.channelSecret);
    expect(lineApi.calls('GET', '/v2/bot/info')).toHaveLength(0);
    expect(await logsOf(friend!.id)).toHaveLength(2);
  });

  it('bot の userId を LINE から取れないアカウントは、そのシークレットで確かめて受ける', async () => {
    const a = await createLineAccount();
    lineApi.on('GET', '/v2/bot/info', { status: 500, json: {} });
    const res = await post({ destination: `Ubot-${a.id}`, events: [textEvent('Ufallback', 'hi')] }, a.channelSecret);
    expect(res.status).toBe(200);
    expect((await friendByLineUserId('Ufallback'))!.lineAccountId).toBe(a.id);
    expect(await testDb().select().from(accountSettings)).toHaveLength(0);
  });

  it('line_accounts に行が無ければ env のシークレットとトークンで受ける', async () => {
    const res = await post({ destination: 'Ubot-env', events: [textEvent('Ubbb', 'hi')] });
    expect(res.status).toBe(200);
    const friend = await friendByLineUserId('Ubbb');
    expect(friend!.lineAccountId).toBeNull();
    const profile = lineApi.calls('GET', '/v2/bot/profile/Ubbb')[0]!;
    expect(profile.headers.authorization).toBe(`Bearer ${TEST_ENV_DEFAULTS.LINE_CHANNEL_ACCESS_TOKEN}`);
  });

  it('同じ webhookEventId のイベントは1回だけ処理する', async () => {
    const event = textEvent('Uccc', 'once');
    await post({ destination: 'Ubot-env', events: [event] });
    await post({ destination: 'Ubot-env', events: [{ ...event, deliveryContext: { isRedelivery: true } }] });
    const friend = await friendByLineUserId('Uccc');
    expect(await logsOf(friend!.id)).toHaveLength(1);
  });

  it('group と room のイベントは何もしない', async () => {
    const event = { ...textEvent('Uddd', 'hi'), source: { type: 'group', groupId: 'G1', userId: 'Uddd' } };
    expect((await post({ destination: 'Ubot-env', events: [event] })).status).toBe(200);
    expect(await testDb().select().from(friends)).toHaveLength(0);
  });
});

describe('follow と unfollow', () => {
  it('友だちを作り、アカウントを書き、マイルを積み、friend_add の step 1 を reply で送る', async () => {
    const account = await createLineAccount();
    mockBotInfo([account]);
    lineApi.on('GET', '/v2/bot/profile/Ufollow', { json: { userId: 'Ufollow', displayName: '花子', pictureUrl: 'https://p.test/a.png' } });
    const scenario = await createScenario({ triggerType: 'friend_add', lineAccountId: account.id });
    await createStep(scenario.id, { stepOrder: 1, messageContent: 'ようこそ' });

    const event = { ...base('Ufollow'), type: 'follow', replyToken: 'reply-follow' };
    const res = await post({ destination: `Ubot-${account.id}`, events: [event] }, account.channelSecret);
    expect(res.status).toBe(200);

    const friend = await friendByLineUserId('Ufollow');
    expect(friend).toMatchObject({ displayName: '花子', lineAccountId: account.id, isFollowing: 1 });
    const [reply] = lineApi.calls('POST', '/v2/bot/message/reply');
    expect(reply!.json()).toMatchObject({ replyToken: 'reply-follow', messages: [{ type: 'text', text: 'ようこそ' }] });
    expect(reply!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    const [out] = await logsOf(friend!.id);
    expect(out).toMatchObject({ direction: 'outgoing', source: 'scenario', deliveryType: 'reply' });

    const events = await testDb().select().from(engagementEvents).where(eq(engagementEvents.eventType, 'friend_registered'));
    expect(events).toHaveLength(1);
    expect(events[0]!.sourceEventId).toBe(`${friend!.id}:friend_registered:${friend!.firstFollowedAt}`);
  });

  it('紹介ルートの intro を push して記録し、run_account_friend_add_scenarios=0 ならアカウントのシナリオを飛ばす', async () => {
    const accountScenario = await createScenario({ triggerType: 'friend_add' });
    await createStep(accountScenario.id, { messageContent: 'account welcome' });
    const routeScenario = await createScenario({ triggerType: 'manual' });
    await createStep(routeScenario.id, { messageContent: 'route welcome' });
    const [template] = await testDb()
      .insert(messageTemplates)
      .values({ id: crypto.randomUUID(), name: 'intro', messageType: 'text', messageContent: '紹介ありがとう' })
      .returning();
    await testDb().insert(entryRoutes).values({
      id: crypto.randomUUID(),
      refCode: 'campaign-a',
      name: 'A',
      scenarioId: routeScenario.id,
      introTemplateId: template!.id,
      runAccountFriendAddScenarios: 0,
    });
    await createFriend({ lineUserId: 'Uref', refCode: 'campaign-a', isFollowing: 0 });

    await post({ destination: 'Ubot-env', events: [{ ...base('Uref'), type: 'follow', replyToken: 'r' }] });

    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(0);
    const pushed = lineApi.calls('POST', '/v2/bot/message/push').map((r) => r.json().messages[0].text);
    expect(pushed).toEqual(['紹介ありがとう', 'route welcome']);
    const friend = await friendByLineUserId('Uref');
    const logs = await logsOf(friend!.id);
    expect(logs.map((l) => l.source).sort()).toEqual(['entry_route', 'scenario']);
  });

  it('unfollow は追従を外し、unfollow_count を足す', async () => {
    await createFriend({ lineUserId: 'Ugone', isFollowing: 1 });
    await post({ destination: 'Ubot-env', events: [{ ...base('Ugone'), type: 'unfollow' }] });
    const friend = await friendByLineUserId('Ugone');
    expect(friend).toMatchObject({ isFollowing: 0, unfollowCount: 1, currentFollowStartedAt: null });
  });
});

describe('テキストの受信と自動応答', () => {
  async function rule(values: Partial<typeof autoReplies.$inferInsert>) {
    await testDb()
      .insert(autoReplies)
      .values({ id: crypto.randomUUID(), keyword: 'k', responseContent: 'r', ...values });
  }

  it('正規化して一致したら reply し、auto_reply として記録し、chats を作らない', async () => {
    await rule({ keyword: '料金', responseContent: '{{name}}さん、料金表です' });
    await createFriend({ lineUserId: 'Uprice', displayName: '太郎' });
    await post({ destination: 'Ubot-env', events: [textEvent('Uprice', ' 料金 ')] });

    const [reply] = lineApi.calls('POST', '/v2/bot/message/reply');
    expect(reply!.json().messages).toEqual([{ type: 'text', text: '太郎さん、料金表です' }]);
    const friend = await friendByLineUserId('Uprice');
    const out = (await logsOf(friend!.id)).find((l) => l.direction === 'outgoing');
    expect(out).toMatchObject({ source: 'auto_reply', deliveryType: 'reply', content: '太郎さん、料金表です' });
    expect(await testDb().select().from(chats)).toHaveLength(0);
  });

  it('一致しなければ chats を unread にする（resolved からも戻す）', async () => {
    const friend = await createFriend({ lineUserId: 'Uchat' });
    await testDb().insert(chats).values({ id: crypto.randomUUID(), friendId: friend.id, status: 'resolved' });
    await post({ destination: 'Ubot-env', events: [textEvent('Uchat', '相談したい')] });
    const [chat] = await testDb().select().from(chats).where(eq(chats.friendId, friend.id));
    expect(chat!.status).toBe('unread');
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(0);
  });

  it('silent は返信しないが一致として扱い、chats を作らない', async () => {
    await rule({ keyword: 'メニュー', responseType: 'silent', responseContent: '' });
    await post({ destination: 'Ubot-env', events: [textEvent('Usilent', 'メニュー')] });
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(0);
    expect(await testDb().select().from(chats)).toHaveLength(0);
  });

  it('{{liff_id}} は受けたアカウントの liff_id を入れる', async () => {
    const account = await createLineAccount({ liffId: '2000000000-abcd' });
    mockBotInfo([account]);
    await rule({ keyword: 'form', responseContent: 'https://liff.line.me/{{liff_id}}?page=form', lineAccountId: account.id });
    await post({ destination: `Ubot-${account.id}`, events: [textEvent('Uliff', 'form')] }, account.channelSecret);
    const [reply] = lineApi.calls('POST', '/v2/bot/message/reply');
    expect(reply!.json().messages[0].text).toBe('https://liff.line.me/2000000000-abcd?page=form');
  });

  it('ほかのアカウントの行には一致しない', async () => {
    const other = await createLineAccount();
    await rule({ keyword: 'hello', lineAccountId: other.id });
    await post({ destination: 'Ubot-env', events: [textEvent('Uother', 'hello')] });
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(0);
  });
});

describe('postback とテキスト以外', () => {
  it('postback は source=postback とアカウントで記録し、正規化せずに照合し、chats を変えない', async () => {
    await testDb().insert(autoReplies).values({ id: crypto.randomUUID(), keyword: 'action=menu', responseContent: 'メニューです' });
    const event = { ...base('Upost'), type: 'postback', replyToken: 'rp', postback: { data: 'action=menu' } };
    await post({ destination: 'Ubot-env', events: [event] });
    const friend = await friendByLineUserId('Upost');
    const incoming = (await logsOf(friend!.id)).find((l) => l.direction === 'incoming');
    expect(incoming).toMatchObject({ messageType: 'text', content: 'action=menu', source: 'postback' });
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(1);
    expect(await testDb().select().from(chats)).toHaveLength(0);
  });

  it('スタンプは表示用の JSON、ファイルはラベルで残し、chats を unread にする', async () => {
    const sticker = { ...base('Ust'), type: 'message', replyToken: 'r1', message: { type: 'sticker', id: 's1', packageId: '11537', stickerId: '52002734', stickerResourceType: 'STATIC' } };
    const file = { ...base('Ust'), type: 'message', replyToken: 'r2', message: { type: 'file', id: 'f1', fileName: 'a.pdf', fileSize: 10 } };
    await post({ destination: 'Ubot-env', events: [sticker, file] });
    const friend = await friendByLineUserId('Ust');
    const logs = await logsOf(friend!.id);
    const stickerLog = logs.find((l) => l.messageType === 'sticker')!;
    expect(JSON.parse(stickerLog.content)).toEqual({
      type: 'sticker',
      packageId: '11537',
      stickerId: '52002734',
      stickerResourceType: 'STATIC',
      stickerUrl: 'https://stickershop.line-scdn.net/stickershop/v1/sticker/52002734/iPhone/sticker@2x.png',
      fallback: '[スタンプ]',
    });
    expect(logs.find((l) => l.messageType === 'file')!.content).toBe('[ファイル: a.pdf]');
    const [chat] = await testDb().select().from(chats).where(eq(chats.friendId, friend!.id));
    expect(chat!.status).toBe('unread');
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(0);
  });

  it('画像は R2 に置き、参照の URL を残す。取れなければラベル', async () => {
    lineApi.on('GET', '/v2/bot/message/img1/content', () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }));
    lineApi.on('GET', '/v2/bot/message/img2/content', { status: 404, json: {} });
    const ok = { ...base('Uimg'), type: 'message', replyToken: 'r1', message: { type: 'image', id: 'img1', contentProvider: { type: 'line' } } };
    const ng = { ...base('Uimg'), type: 'message', replyToken: 'r2', message: { type: 'image', id: 'img2', contentProvider: { type: 'line' } } };
    await post({ destination: 'Ubot-env', events: [ok, ng] });
    const friend = await friendByLineUserId('Uimg');
    const contents = (await logsOf(friend!.id)).map((l) => l.content).sort();
    const url = 'https://linecast.test/images/incoming-unknown-img1.png';
    expect(contents).toEqual([JSON.stringify({ originalContentUrl: url, previewImageUrl: url }), '[画像]'].sort());
    expect(testImages().objects.has('incoming-unknown-img1.png')).toBe(true);
  });
});
