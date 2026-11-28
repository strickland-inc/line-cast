import { chats, engagementEvents, formOpens, formSubmissions, forms, friendScenarios, friendTags, friends, messageTemplates, messagesLog, trackedLinks } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount, lineApi, setEnv, testDb } from '../helpers';
import { createScenario, createTag } from '../core/fixtures';
import { createForm, mockExternalHook, mockIdTokens } from './forms-fixtures';

const TOKEN = 'id-token-1';
const auth = { headers: { Authorization: `Bearer ${TOKEN}` } };

async function liffFriend(values: Parameters<typeof createFriend>[0] = {}) {
  const friend = await createFriend(values);
  mockIdTokens({ [TOKEN]: friend.lineUserId });
  return friend;
}

function pushes() {
  return lineApi.calls('POST', '/v2/bot/message/push').map((r) => r.json());
}

describe('POST /api/forms/:id/opened', () => {
  it('ID トークンの本人で記録する', async () => {
    const form = await createForm();
    const friend = await liffFriend({ displayName: '太郎' });
    const res = await call('POST', `/api/forms/${form.id}/opened`, auth);
    expect(res.json()).toEqual({ success: true });
    const [row] = await testDb().select().from(formOpens);
    expect(row).toMatchObject({ formId: form.id, friendId: friend.id, friendName: '太郎' });
  });

  it('トークンが無ければ匿名で記録する', async () => {
    const form = await createForm();
    await call('POST', `/api/forms/${form.id}/opened`);
    const [row] = await testDb().select().from(formOpens);
    expect(row).toMatchObject({ formId: form.id, friendId: null, friendName: null });
  });

  it('LINE ログインの候補はアカウントの login_channel_id も試す', async () => {
    const form = await createForm();
    await createLineAccount({ loginChannelId: '2000000999' });
    const friend = await createFriend();
    mockIdTokens({ [TOKEN]: friend.lineUserId }, ['2000000999']);
    await call('POST', `/api/forms/${form.id}/opened`, auth);
    const [row] = await testDb().select().from(formOpens);
    expect(row!.friendId).toBe(friend.id);
    expect(lineApi.calls('POST', '/oauth2/v2.1/verify').map((r) => r.form().get('client_id'))).toEqual(['1000000000', '2000000999']);
  });

  it('フォームが無ければ書かずに 200', async () => {
    const res = await call('POST', '/api/forms/nope/opened');
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect(await testDb().select().from(formOpens)).toHaveLength(0);
  });
});

describe('POST /api/forms/:id/partial', () => {
  it('data を友だちの metadata に浅くマージする', async () => {
    const friend = await liffFriend({ metadata: '{"a":1,"b":2}' });
    const res = await call('POST', '/api/forms/any/partial', { ...auth, json: { data: { b: 3, c: 'x' } } });
    expect(res.json()).toEqual({ success: true });
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(JSON.parse(row!.metadata)).toEqual({ a: 1, b: 3, c: 'x' });
  });

  it('トークンが通らなければ 401', async () => {
    const res = await call('POST', '/api/forms/any/partial', { headers: { Authorization: 'Bearer bad' }, json: { data: {} } });
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Unauthorized' });
  });

  it('友だちが居なければ 404、data が object でなければ 400', async () => {
    mockIdTokens({ [TOKEN]: 'Uffffffffffffffffffffffffffffffff' });
    const missing = await call('POST', '/api/forms/any/partial', { ...auth, json: { data: {} } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Friend not found' });
    const bad = await call('POST', '/api/forms/any/partial', { ...auth, json: { data: 'x' } });
    expect(bad.status).toBe(400);
  });
});

describe('POST /api/forms/:id/submit', () => {
  it('回答を保存し、マイルを積み、設定の確認メッセージを友だちのアカウントから送って記録する', async () => {
    const account = await createLineAccount({ liffId: '1234-abcd' });
    const friend = await liffFriend({ displayName: '花子', lineAccountId: account.id, metadata: '{"old":1}' });
    const tag = await createTag();
    const scenario = await createScenario();
    const form = await createForm({
      fields: JSON.stringify([{ name: 'email', label: 'メール', type: 'email', required: true }]),
      onSubmitTagId: tag.id,
      onSubmitScenarioId: scenario.id,
      onSubmitMessageType: 'text',
      onSubmitMessageContent: '{{name}}さん、ありがとう {{form_url:abc}}',
    });

    const res = await call('POST', `/api/forms/${form.id}/submit`, {
      ...auth,
      json: { data: { email: 'h@example.test', _skipWebhook: true, _webhookVerified: true } },
    });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ formId: form.id, friendId: friend.id, data: { email: 'h@example.test' } });

    const [submission] = await testDb().select().from(formSubmissions);
    expect(JSON.parse(submission!.data)).toEqual({ email: 'h@example.test' });
    const [formRow] = await testDb().select().from(forms).where(eq(forms.id, form.id));
    expect(formRow!.submitCount).toBe(1);

    const [friendRow] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(JSON.parse(friendRow!.metadata)).toEqual({ old: 1, email: 'h@example.test' });
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(1);
    expect(await testDb().select().from(friendScenarios).where(eq(friendScenarios.friendId, friend.id))).toHaveLength(1);
    const events = await testDb().select().from(engagementEvents);
    expect(events.map((e) => e.eventType)).toContain('form_submitted');

    const [push] = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(push!.headers['x-line-retry-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(push!.json()).toEqual({
      to: friend.lineUserId,
      messages: [{ type: 'text', text: '花子さん、ありがとう https://liff.line.me/1234-abcd?page=form&id=abc' }],
    });
    const [log] = await testDb().select().from(messagesLog);
    expect(log).toMatchObject({ friendId: friend.id, direction: 'outgoing', source: 'external', deliveryType: 'push', lineAccountId: account.id });
    const [chat] = await testDb().select().from(chats);
    expect(chat).toMatchObject({ friendId: friend.id, status: 'in_progress' });
  });

  it('設定が無ければ回答の一覧の Flex を送る（宣伝文は入れない）', async () => {
    const friend = await liffFriend({ displayName: '花子' });
    const form = await createForm({ saveToMetadata: 0, fields: JSON.stringify([{ name: 'q', label: '質問', type: 'text' }]) });
    await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: { q: ['a', 'b'], other: '' } } });
    const [message] = pushes()[0].messages;
    expect(message.type).toBe('flex');
    expect(message.altText).toBe('診断結果');
    const texts = JSON.stringify(message.contents);
    expect(texts).toContain('花子さんの回答');
    expect(texts).toContain('質問');
    expect(texts).toContain('a, b');
    expect(texts).not.toContain('LINE CAST');
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(row!.metadata).toBe('{}');
  });

  it('本文の trackedLinkId の特典テンプレートが最優先。{displayName} を入れる', async () => {
    await liffFriend({ displayName: '花子' });
    await testDb().insert(messageTemplates).values({ id: 't1', name: '特典', messageType: 'text', messageContent: '{displayName}さんへ特典' });
    await testDb().insert(trackedLinks).values({ id: 'link-1', name: 'L', originalUrl: 'https://example.test', rewardTemplateId: 't1' });
    const form = await createForm({ onSubmitMessageType: 'text', onSubmitMessageContent: 'ignored' });
    await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {}, trackedLinkId: 'link-1' } });
    expect(pushes()[0].messages).toEqual([{ type: 'text', text: '花子さんへ特典' }]);
  });

  it('実在するリンクに特典が無ければ、最初の流入リンクの特典を使わない', async () => {
    await testDb().insert(messageTemplates).values({ id: 't1', name: '特典', messageType: 'text', messageContent: 'first touch' });
    await testDb().insert(trackedLinks).values([
      { id: 'first', name: 'F', originalUrl: 'https://example.test', rewardTemplateId: 't1' },
      { id: 'none', name: 'N', originalUrl: 'https://example.test' },
    ]);
    await liffFriend({ firstTrackedLinkId: 'first' });
    const form = await createForm({ onSubmitMessageType: 'text', onSubmitMessageContent: 'form message' });
    await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {}, trackedLinkId: 'none' } });
    expect(pushes()[0].messages).toEqual([{ type: 'text', text: 'form message' }]);
  });

  it('外部 webhook が不合格なら失敗の文を送り、_webhookResult つきで保存して 201', async () => {
    await liffFriend();
    const calls = mockExternalHook('hook.example.test', () => Response.json({ eligible: false, reason: 'no' }));
    const tag = await createTag();
    const form = await createForm({
      onSubmitWebhookUrl: 'https://hook.example.test/check',
      onSubmitWebhookHeaders: '{"X-Key":"k"}',
      onSubmitWebhookFailMessage: '条件を満たしていません',
      onSubmitTagId: tag.id,
    });
    const res = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: { handle: 'abc' } } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ webhookPassed: false, webhookData: { eligible: false, reason: 'no' } });
    expect(calls[0]).toMatchObject({ method: 'POST', body: '{"handle":"abc"}' });
    expect(calls[0]!.headers.get('x-key')).toBe('k');
    expect(pushes().map((p) => p.messages)).toEqual([[{ type: 'text', text: '条件を満たしていません' }]]);
    const [row] = await testDb().select().from(formSubmissions);
    expect(JSON.parse(row!.data)).toEqual({ handle: 'abc', _webhookResult: { eligible: false, reason: 'no' } });
    expect(await testDb().select().from(friendTags)).toHaveLength(0);
  });

  it('URL に {項目} があれば GET で置き換え、合格で join_url の Flex も送る', async () => {
    await liffFriend();
    const calls = mockExternalHook('hook.example.test', () => Response.json({ data: { eligible: true }, join_url: 'https://meet.example.test/j' }));
    const form = await createForm({ onSubmitWebhookUrl: 'https://hook.example.test/u/{handle}' });
    const res = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: { handle: 'a b' } } });
    expect(res.status).toBe(201);
    expect(res.json().data.webhookPassed).toBeUndefined();
    expect(calls[0]).toMatchObject({ method: 'GET', url: 'https://hook.example.test/u/a%20b' });
    const alts = pushes().map((p) => p.messages[0].altText);
    expect(alts).toContain('ヒアリングの準備ができました');
    expect(alts).toContain('診断結果');
  });

  it('webhook の HTTP 失敗は不合格', async () => {
    await liffFriend();
    mockExternalHook('hook.example.test', () => new Response('x', { status: 500 }));
    const form = await createForm({ onSubmitWebhookUrl: 'https://hook.example.test/check' });
    const res = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {} } });
    expect(res.json().data).toMatchObject({ webhookPassed: false, webhookData: { error: 'HTTP 500' } });
  });

  it('友だちのアカウントが無効なら確認メッセージは送らないが、回答は受ける', async () => {
    const account = await createLineAccount({ isActive: 0 });
    await liffFriend({ lineAccountId: account.id });
    const form = await createForm();
    const res = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {} } });
    expect(res.status).toBe(201);
    expect(pushes()).toHaveLength(0);
  });

  it('検査の順と文言: フォーム → 有効 → トークン → 友だち → 必須', async () => {
    const missing = await call('POST', '/api/forms/nope/submit', { ...auth, json: { data: {} } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Form not found' });

    const inactive = await createForm({ isActive: 0 });
    const closed = await call('POST', `/api/forms/${inactive.id}/submit`, { json: { data: {} } });
    expect(closed.status).toBe(400);
    expect(closed.json()).toEqual({ success: false, error: 'This form is no longer accepting responses' });

    const form = await createForm({ fields: JSON.stringify([{ name: 'email', label: 'メール', type: 'email', required: true }]) });
    const noToken = await call('POST', `/api/forms/${form.id}/submit`, { json: { data: {} } });
    expect(noToken.status).toBe(401);
    expect(noToken.json()).toEqual({ success: false, error: 'Unauthorized' });

    mockIdTokens({ [TOKEN]: 'Ueeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' });
    const noFriend = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {} } });
    expect(noFriend.status).toBe(404);
    expect(noFriend.json()).toEqual({ success: false, error: 'Friend not found' });

    await liffFriend();
    const required = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: { email: '' } } });
    expect(required.status).toBe(400);
    expect(required.json()).toEqual({ success: false, error: 'メール は必須項目です' });
    expect(await testDb().select().from(formSubmissions)).toHaveLength(0);
  });

  it('本文が JSON でなければ 400', async () => {
    const form = await createForm();
    const res = await call('POST', `/api/forms/${form.id}/submit`, { ...auth, body: 'not json', headers: { ...auth.headers, 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'Invalid JSON body' });
  });

  it('WORKER_URL があれば計測リンクの土台にする', async () => {
    setEnv({ WORKER_URL: 'https://worker.example.test' });
    await liffFriend();
    const form = await createForm({ onSubmitMessageType: 'text', onSubmitMessageContent: 'see https://worker.example.test/t/abc' });
    await call('POST', `/api/forms/${form.id}/submit`, { ...auth, json: { data: {} } });
    expect(pushes()[0].messages[0].text).toMatch(/^see https:\/\/worker\.example\.test\/t\/abc\?f=[^&]+&fs=/);
  });
});
