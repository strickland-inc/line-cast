import { automationLogs, automations, friendScenarios, friendTags, friends, messagesLog, scoringRules, templates } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { processAutomations } from '../../src/server/automations/run';
import { fireEvent, type FiredEvent } from '../../src/server/events/bus';
import { call, cookieSession, createFriend, createLineAccount, createStaff, lineApi, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { createScenario, createStep, createTag } from '../core/fixtures';

const ADMIN_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };

async function insertAutomation(values: Partial<typeof automations.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(automations)
    .values({ id: crypto.randomUUID(), name: 'rule', eventType: 'message_received', actions: '[]', ...values })
    .returning();
  return row!;
}

async function logsFor(automationId: string) {
  return testDb().select().from(automationLogs).where(eq(automationLogs.automationId, automationId));
}

function event(values: Partial<FiredEvent> & { friendId: string | null }): FiredEvent {
  return { type: 'message_received', lineAccountId: null, eventData: {}, ...values };
}

// ─── ルート ───────────────────────────────────────────────────────────────────

describe('POST /api/automations', () => {
  it('owner は 201 で作り、lineAccountId を同じ INSERT で保存して返す', async () => {
    const account = await createLineAccount();
    const res = await call('POST', '/api/automations', {
      bearer: FAKE_ENV_KEY,
      json: { name: 'r', eventType: 'tag_change', actions: [{ type: 'add_tag', params: { tagId: 't' } }], priority: 3, lineAccountId: account.id },
    });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ name: 'r', eventType: 'tag_change', isActive: true, priority: 3, lineAccountId: account.id });
    expect(Object.keys(data).sort()).toEqual(['actions', 'createdAt', 'eventType', 'id', 'isActive', 'lineAccountId', 'name', 'priority']);
    const [row] = await testDb().select().from(automations).where(eq(automations.id, data.id));
    expect(row!.lineAccountId).toBe(account.id);
    expect(JSON.parse(row!.conditions)).toEqual({});
  });

  it('admin は cookie と CSRF で作れる', async () => {
    const admin = await createStaff({ role: 'admin' });
    const res = await call('POST', '/api/automations', { ...cookieSession(admin.apiKey), json: { name: 'r', eventType: 'x', actions: [] } });
    expect(res.status).toBe(201);
  });

  it('staff は 403、未認証は 401', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', '/api/automations', { bearer: staff.apiKey, json: { name: 'r', eventType: 'x', actions: [] } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(ADMIN_ONLY);
    expect((await call('POST', '/api/automations', { json: {} })).status).toBe(401);
  });

  it('必須が欠ければ 400', async () => {
    const res = await call('POST', '/api/automations', { bearer: FAKE_ENV_KEY, json: { name: 'r', eventType: 'x' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'name, eventType, actions are required' });
  });
});

describe('GET /api/automations', () => {
  it('lineAccountId でそのアカウントと共通の行を priority の順に返す', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const global = await insertAutomation({ name: 'global', priority: 1 });
    const mine = await insertAutomation({ name: 'mine', priority: 5, lineAccountId: a.id });
    await insertAutomation({ name: 'other', lineAccountId: b.id });
    const staff = await createStaff();
    const res = await call('GET', `/api/automations?lineAccountId=${a.id}`, { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data.map((r: { id: string }) => r.id)).toEqual([mine.id, global.id]);
    expect(res.json().data[1]).toMatchObject({ conditions: {}, actions: [], isActive: true, lineAccountId: null });
    const all = await call('GET', '/api/automations', { bearer: staff.apiKey });
    expect(all.json().data).toHaveLength(3);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/automations')).status).toBe(401);
  });
});

describe('/api/automations/:id', () => {
  it('GET は直近のログつき。無ければ 404', async () => {
    const friend = await createFriend();
    const rule = await insertAutomation();
    await testDb().insert(automationLogs).values({ id: 'log1', automationId: rule.id, friendId: friend.id, eventData: '{"text":"a"}', actionsResult: '[]', status: 'success' });
    const res = await call('GET', `/api/automations/${rule.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json().data.logs).toEqual([
      { id: 'log1', friendId: friend.id, eventData: { text: 'a' }, actionsResult: [], status: 'success', createdAt: expect.any(String) },
    ]);
    const missing = await call('GET', '/api/automations/nope', { bearer: FAKE_ENV_KEY });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Automation not found' });
  });

  it('PUT は渡した項目だけを変え、lineAccountId は変えない', async () => {
    const account = await createLineAccount();
    const rule = await insertAutomation({ lineAccountId: account.id });
    const res = await call('PUT', `/api/automations/${rule.id}`, {
      bearer: FAKE_ENV_KEY,
      json: { name: 'renamed', isActive: false, conditions: { keyword: 'x' }, lineAccountId: null },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({
      id: rule.id,
      name: 'renamed',
      eventType: 'message_received',
      conditions: { keyword: 'x' },
      actions: [],
      isActive: false,
      priority: 0,
      lineAccountId: account.id,
    });
    expect((await call('PUT', '/api/automations/nope', { bearer: FAKE_ENV_KEY, json: {} })).status).toBe(404);
  });

  it('PUT の型の誤りは 400、staff は 403', async () => {
    const rule = await insertAutomation();
    expect((await call('PUT', `/api/automations/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { isActive: 'yes' } })).status).toBe(400);
    const staff = await createStaff();
    expect((await call('PUT', `/api/automations/${rule.id}`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
    expect((await call('DELETE', `/api/automations/${rule.id}`, { bearer: staff.apiKey })).status).toBe(403);
  });

  it('DELETE は消し、無くても 200', async () => {
    const rule = await insertAutomation();
    expect((await call('DELETE', `/api/automations/${rule.id}`, { bearer: FAKE_ENV_KEY })).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(automations)).toHaveLength(0);
    expect((await call('DELETE', '/api/automations/nope', { bearer: FAKE_ENV_KEY })).status).toBe(200);
    expect((await call('DELETE', '/api/automations/nope')).status).toBe(401);
  });

  it('GET logs は limit を守り、上限は 500', async () => {
    const rule = await insertAutomation();
    for (let i = 0; i < 3; i++) {
      await testDb().insert(automationLogs).values({ id: `l${i}`, automationId: rule.id, status: 'success', createdAt: `2026-01-0${i + 1}T00:00:00.000` });
    }
    const res = await call('GET', `/api/automations/${rule.id}/logs?limit=2`, { bearer: FAKE_ENV_KEY });
    expect(res.json().data.map((l: { id: string }) => l.id)).toEqual(['l2', 'l1']);
    expect(res.json().data[0]).toMatchObject({ automationId: rule.id, eventData: null, actionsResult: null });
    const nan = await call('GET', `/api/automations/${rule.id}/logs?limit=abc`, { bearer: FAKE_ENV_KEY });
    expect(nan.json().data).toHaveLength(3);
    expect((await call('GET', `/api/automations/${rule.id}/logs`)).status).toBe(401);
  });
});

// ─── 実行 ─────────────────────────────────────────────────────────────────────

describe('processAutomations の条件とアカウント', () => {
  it('keyword は message_received で NFKC の部分一致、keyword_exact は完全一致', async () => {
    const friend = await createFriend();
    const contains = await insertAutomation({ conditions: JSON.stringify({ keyword: 'ＡＢＣ' }) });
    const exact = await insertAutomation({ conditions: JSON.stringify({ keyword_exact: 'hello' }) });
    await processAutomations(event({ friendId: friend.id, eventData: { text: 'xx ABC yy' } }));
    expect(await logsFor(contains.id)).toHaveLength(1);
    expect(await logsFor(exact.id)).toHaveLength(0);
    await processAutomations(event({ friendId: friend.id, eventData: { text: ' hello ' } }));
    expect(await logsFor(exact.id)).toHaveLength(1);
  });

  it('postback では正規化しない。本文が無ければ keyword は不一致', async () => {
    const friend = await createFriend();
    const rule = await insertAutomation({ eventType: 'postback', conditions: JSON.stringify({ keyword: 'ＡＢＣ' }) });
    await processAutomations(event({ type: 'postback', friendId: friend.id, eventData: { text: 'abc' } }));
    await processAutomations(event({ type: 'postback', friendId: friend.id, eventData: {} }));
    expect(await logsFor(rule.id)).toHaveLength(0);
  });

  it('score_threshold と tag_id', async () => {
    const friend = await createFriend();
    const rule = await insertAutomation({ eventType: 'tag_change', conditions: JSON.stringify({ score_threshold: 10, tag_id: 't1' }) });
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, eventData: { tagId: 't1', currentScore: 5 } }));
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, eventData: { tagId: 't2', currentScore: 50 } }));
    expect(await logsFor(rule.id)).toHaveLength(0);
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, eventData: { tagId: 't1', currentScore: 10 } }));
    expect(await logsFor(rule.id)).toHaveLength(1);
  });

  it('アカウント: 未指定と一致は動く。受信アカウント不明は tag_change 以外だけ動く', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const friend = await createFriend();
    const bound = await insertAutomation({ lineAccountId: a.id });
    const tagBound = await insertAutomation({ eventType: 'tag_change', lineAccountId: a.id });
    await processAutomations(event({ friendId: friend.id, lineAccountId: b.id }));
    expect(await logsFor(bound.id)).toHaveLength(0);
    await processAutomations(event({ friendId: friend.id, lineAccountId: null }));
    expect(await logsFor(bound.id)).toHaveLength(1);
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, lineAccountId: null }));
    expect(await logsFor(tagBound.id)).toHaveLength(0);
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, lineAccountId: a.id }));
    expect(await logsFor(tagBound.id)).toHaveLength(1);
  });

  it('無効なルールは動かない', async () => {
    const friend = await createFriend();
    const rule = await insertAutomation({ isActive: 0 });
    await processAutomations(event({ friendId: friend.id }));
    expect(await logsFor(rule.id)).toHaveLength(0);
  });
});

describe('processAutomations のアクション', () => {
  it('send_message は reply token があれば reply し、ログは automation・reply・送ったアカウント', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const rule = await insertAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { content: 'hi {{name}}' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id, eventData: { replyToken: 'rt', text: 'x' } }));
    const [reply] = lineApi.calls('POST', '/v2/bot/message/reply');
    expect(reply!.json()).toEqual({ replyToken: 'rt', messages: [{ type: 'text', text: 'hi {{name}}' }] });
    expect(reply!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    const [log] = await testDb().select().from(messagesLog);
    expect(log).toMatchObject({ source: 'automation', deliveryType: 'reply', lineAccountId: account.id, friendId: friend.id, content: 'hi {{name}}' });
    const [entry] = await logsFor(rule.id);
    expect(entry!.status).toBe('success');
    expect(JSON.parse(entry!.eventData!)).toEqual({ text: 'x' });
  });

  it('reply token が無効（400）なら push に切り替え、同じイベントの次の送信も push', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    lineApi.on('POST', '/v2/bot/message/reply', { status: 400, json: { message: 'Invalid reply token' } });
    await insertAutomation({ priority: 2, actions: JSON.stringify([{ type: 'send_message', params: { content: 'one' } }]) });
    await insertAutomation({ priority: 1, actions: JSON.stringify([{ type: 'send_message', params: { content: 'two' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id, eventData: { replyToken: 'rt' } }));
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(1);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes.map((p) => p.json().messages[0].text)).toEqual(['one', 'two']);
    expect(pushes[0]!.json().to).toBe(friend.lineUserId);
    const logs = await testDb().select().from(messagesLog);
    expect(logs.map((l) => l.deliveryType)).toEqual(['push', 'push']);
  });

  it('reply が成功したら次の送信は push（reply token は1回だけ）', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await insertAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { content: 'a' } }, { type: 'send_message', params: { content: 'b' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id, eventData: { replyToken: 'rt' } }));
    expect(lineApi.calls('POST', '/v2/bot/message/reply')).toHaveLength(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
  });

  it('reply の 500 は push に落とさず失敗として残す', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    lineApi.on('POST', '/v2/bot/message/reply', { status: 500, text: 'boom' });
    const rule = await insertAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { content: 'a' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id, eventData: { replyToken: 'rt' } }));
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
    expect((await logsFor(rule.id))[0]!.status).toBe('failed');
  });

  it('send_message はテンプレートの本文を使い、Flex を組み立てる', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await testDb().insert(templates).values({
      id: 'tpl',
      name: 'tpl',
      messageType: 'flex',
      messageContent: JSON.stringify({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: 'Flex!' }] } }),
    });
    await insertAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { template_id: 'tpl', content: 'fallback' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id }));
    const [push] = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push!.json().messages[0]).toMatchObject({ type: 'flex', altText: 'Flex!' });
    const [log] = await testDb().select().from(messagesLog);
    expect(log).toMatchObject({ messageType: 'flex', templateIdAtSend: 'tpl', deliveryType: 'push' });
  });

  it('send_message はアカウント不明なら友だちのアカウントから送る。tag_change で不明なら失敗', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await insertAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { content: 'a' } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: null }));
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);

    const tagRule = await insertAutomation({ eventType: 'tag_change', actions: JSON.stringify([{ type: 'send_message', params: { content: 'a' } }]) });
    await processAutomations(event({ type: 'tag_change', friendId: friend.id, lineAccountId: null }));
    const [entry] = await logsFor(tagRule.id);
    expect(entry!.status).toBe('failed');
    expect(JSON.parse(entry!.actionsResult!)[0].error).toBe('LINE account credentials are unavailable for this action');
  });

  it('add_tag はタグを付けて tag_added シナリオに登録する（即時には送らない）。remove_tag は外す', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const tag = await createTag();
    const scenario = await createScenario({ triggerType: 'tag_added', triggerTagId: tag.id });
    await createStep(scenario.id);
    await insertAutomation({ actions: JSON.stringify([{ type: 'add_tag', params: { tagId: tag.id } }]) });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id }));
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(1);
    expect(await testDb().select().from(friendScenarios).where(eq(friendScenarios.friendId, friend.id))).toHaveLength(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);

    await insertAutomation({ eventType: 'remove', actions: JSON.stringify([{ type: 'remove_tag', params: { tagId: tag.id } }]) });
    await processAutomations(event({ type: 'remove', friendId: friend.id }));
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(0);
  });

  it('start_scenario は登録だけで送らない', async () => {
    const friend = await createFriend();
    const scenario = await createScenario();
    await createStep(scenario.id);
    await insertAutomation({ actions: JSON.stringify([{ type: 'start_scenario', params: { scenarioId: scenario.id } }]) });
    await processAutomations(event({ friendId: friend.id }));
    const [row] = await testDb().select().from(friendScenarios);
    expect(row).toMatchObject({ scenarioId: scenario.id, currentStepOrder: -1, status: 'active' });
    expect(lineApi.requests).toHaveLength(0);
  });

  it('send_webhook は {friendId, ...eventData} を POST し、replyToken を入れない', async () => {
    const friend = await createFriend();
    const sent: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://hooks.example.test/')) {
        sent.push({ url, body: String(init?.body) });
        return new Response('ok');
      }
      return lineApi.fetch(input, init);
    });
    await insertAutomation({ actions: JSON.stringify([{ type: 'send_webhook', params: { url: 'https://hooks.example.test/x' } }]) });
    await processAutomations(event({ friendId: friend.id, eventData: { text: 'hi', replyToken: 'secret' } }));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body)).toEqual({ friendId: friend.id, text: 'hi' });
  });

  it('switch_rich_menu と remove_rich_menu は友だちのアカウントで link と unlink', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await insertAutomation({
      actions: JSON.stringify([{ type: 'switch_rich_menu', params: { richMenuId: 'richmenu-1' } }, { type: 'remove_rich_menu', params: {} }]),
    });
    await processAutomations(event({ friendId: friend.id, lineAccountId: account.id }));
    const link = lineApi.calls('POST', `/v2/bot/user/${friend.lineUserId}/richmenu/richmenu-1`);
    expect(link).toHaveLength(1);
    expect(link[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(lineApi.calls('DELETE', `/v2/bot/user/${friend.lineUserId}/richmenu`)).toHaveLength(1);
  });

  it('set_metadata は {{message}} を JSON の文字列として埋め、null も値として残す', async () => {
    const friend = await createFriend({ metadata: JSON.stringify({ keep: 1, drop: 'x' }) });
    await insertAutomation({ actions: JSON.stringify([{ type: 'set_metadata', params: { data: '{"last":"{{message}}","drop":null}' } }]) });
    await processAutomations(event({ friendId: friend.id, eventData: { text: 'he said "hi"\nok' } }));
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(JSON.parse(row!.metadata)).toEqual({ keep: 1, drop: null, last: 'he said "hi"\nok' });
  });

  it('一部が失敗すれば partial、全部失敗なら failed。friendId が無ければ send_webhook 以外は失敗', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    const partial = await insertAutomation({
      actions: JSON.stringify([{ type: 'add_tag', params: { tagId: tag.id } }, { type: 'set_metadata', params: { data: 'not json' } }]),
    });
    await processAutomations(event({ friendId: friend.id }));
    expect((await logsFor(partial.id))[0]!.status).toBe('partial');

    const noFriend = await insertAutomation({ eventType: 'cv_fire', actions: JSON.stringify([{ type: 'add_tag', params: { tagId: tag.id } }]) });
    await processAutomations(event({ type: 'cv_fire', friendId: null }));
    const [entry] = await logsFor(noFriend.id);
    expect(entry!.status).toBe('failed');
    expect(entry!.friendId).toBeNull();
    expect(JSON.parse(entry!.actionsResult!)).toEqual([{ action: 'add_tag', success: false, error: 'friendId is required for this action' }]);
  });
});

describe('イベントバスを通したとき', () => {
  it('第1段のスコアリングで足したスコアを、第2段の score_threshold が見る', async () => {
    const friend = await createFriend();
    await testDb().insert(scoringRules).values({ id: 'sr', name: 'msg', eventType: 'message_received', scoreValue: 10 });
    const rule = await insertAutomation({ conditions: JSON.stringify({ score_threshold: 10 }) });
    await fireEvent({ type: 'message_received', friendId: friend.id, lineAccountId: null, eventData: { text: 'x' } });
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(row!.score).toBe(10);
    const [entry] = await logsFor(rule.id);
    expect(JSON.parse(entry!.eventData!)).toEqual({ text: 'x', currentScore: 10 });
  });
});
