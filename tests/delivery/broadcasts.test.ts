import { accountSettings, broadcastInsights, broadcasts, friendTags, messagesLog, notifications, tags } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { createJobContext } from '../../src/server/jobs';
import {
  processInsightFetch,
  processQueuedBroadcasts,
  processScheduledBroadcasts,
  queuedAudienceParts,
  recoverStalledBroadcasts,
  resetInsightThrottle,
  runLogRetention,
  selectAudience,
} from '../../src/server/broadcasts';
import { call, createFriend, createLineAccount, createStaff, flushWaitUntil, lineApi, monthlyLimitReply, setEnv, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const OWNER = FAKE_ENV_KEY;
const silent = { info: () => {}, warn: () => {}, error: () => {} };
const jobCtx = (now = new Date()) => createJobContext({ now, logger: silent, sleep: async () => {} });

async function createTag(name = 'VIP') {
  const [row] = await testDb().insert(tags).values({ id: crypto.randomUUID(), name }).returning();
  return row!;
}

async function tagFriend(friendId: string, tagId: string) {
  await testDb().insert(friendTags).values({ friendId, tagId });
}

async function insertBroadcast(values: Partial<typeof broadcasts.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(broadcasts)
    .values({ id: crypto.randomUUID(), title: 'お知らせ', messageType: 'text', messageContent: 'こんにちは', targetType: 'all', ...values })
    .returning();
  return row!;
}

async function getRow(id: string) {
  const [row] = await testDb().select().from(broadcasts).where(eq(broadcasts.id, id));
  return row!;
}

async function logsFor(broadcastId: string) {
  return testDb().select().from(messagesLog).where(eq(messagesLog.broadcastId, broadcastId));
}

describe('GET /api/broadcasts', () => {
  it('一覧を返し、lineAccountId で絞ると重複除外の配信も含める', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const own = await insertBroadcast({ lineAccountId: a.id, createdAt: '2026-01-01 00:00:00' });
    const dedup = await insertBroadcast({ targetType: 'multi-account-dedup', accountIds: JSON.stringify([b.id, a.id]), createdAt: '2026-01-02 00:00:00' });
    await insertBroadcast({ lineAccountId: b.id });
    const res = await call('GET', `/api/broadcasts?lineAccountId=${a.id}`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const ids = res.json().data.map((x: { id: string }) => x.id);
    expect(ids).toEqual([dedup.id, own.id]);
    expect(res.json().data[1]).toMatchObject({ trackLinks: true, lastError: null, segmentConditions: null, accountIds: null });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/broadcasts')).status).toBe(401);
  });
});

describe('POST /api/broadcasts', () => {
  const body = { title: 'T', messageType: 'text', messageContent: 'hi {{name}}', targetType: 'all' };

  it('201 で作る。Idempotency-Key は id になり、同じ中身の再送は 200 と Idempotency-Replayed', async () => {
    const key = crypto.randomUUID();
    const res = await call('POST', '/api/broadcasts', { bearer: OWNER, json: body, headers: { 'Idempotency-Key': key } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ id: key, status: 'draft', title: 'T' });
    const again = await call('POST', '/api/broadcasts', { bearer: OWNER, json: body, headers: { 'Idempotency-Key': key } });
    expect(again.status).toBe(200);
    expect(again.headers.get('Idempotency-Replayed')).toBe('true');
    const different = await call('POST', '/api/broadcasts', { bearer: OWNER, json: { ...body, title: 'X' }, headers: { 'Idempotency-Key': key } });
    expect(different.status).toBe(409);
  });

  it('segmentConditions を保存する（直したもの）', async () => {
    const conditions = { operator: 'AND', rules: [{ type: 'ref_code', value: 'abc' }] };
    const res = await call('POST', '/api/broadcasts', { bearer: OWNER, json: { ...body, targetType: 'segment', segmentConditions: conditions } });
    expect(res.status).toBe(201);
    expect(res.json().data.segmentConditions).toEqual(conditions);
  });

  it('入力の誤りは 400', async () => {
    expect((await call('POST', '/api/broadcasts', { bearer: OWNER, json: { title: 'T' } })).json()).toEqual({
      success: false,
      error: 'title, messageType, messageContent, and targetType are required',
    });
    const badKey = await call('POST', '/api/broadcasts', { bearer: OWNER, json: body, headers: { 'Idempotency-Key': 'nope' } });
    expect(badKey.json().error).toBe('Idempotency-Key must be a UUID');
    const vars = await call('POST', '/api/broadcasts', { bearer: OWNER, json: { ...body, messageContent: '{{uid}}' } });
    expect(vars.json().error).toBe('Unsupported broadcast variables: {{uid}}');
    const tag = await call('POST', '/api/broadcasts', { bearer: OWNER, json: { ...body, targetType: 'tag' } });
    expect(tag.json().error).toBe('targetTagId is required when targetType is "tag"');
    const seg = await call('POST', '/api/broadcasts', { bearer: OWNER, json: { ...body, segmentConditions: { operator: 'AND', rules: [{ type: 'x' }] } } });
    expect(seg.status).toBe(400);
  });

  it('予約つきの作成は staff だと 403、下書きなら staff でも作れる', async () => {
    const staff = await createStaff({ role: 'staff' });
    const scheduled = await call('POST', '/api/broadcasts', { bearer: staff.apiKey, json: { ...body, scheduledAt: '2030-01-01T00:00:00+09:00' } });
    expect(scheduled.status).toBe(403);
    expect((await call('POST', '/api/broadcasts', { bearer: staff.apiKey, json: body })).status).toBe(201);
  });
});

describe('PUT・DELETE /api/broadcasts/:id', () => {
  it('編集で進捗の列と insight を消し、scheduledAt で状態を合わせる', async () => {
    const row = await insertBroadcast({ successCount: 3, dedupProgress: '{}', lineRequestId: 'r' });
    await testDb().insert(broadcastInsights).values({ id: crypto.randomUUID(), broadcastId: row.id, status: 'ready' });
    const res = await call('PUT', `/api/broadcasts/${row.id}`, {
      bearer: OWNER,
      json: { title: '新', scheduledAt: '2030-01-01T09:00:00+09:00', segmentConditions: { operator: 'OR', rules: [] } },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ title: '新', status: 'scheduled', successCount: 0, lineRequestId: null, segmentConditions: { operator: 'OR', rules: [] } });
    expect(await testDb().select().from(broadcastInsights)).toHaveLength(0);
  });

  it('送信済みは 400、無ければ 404、staff の予約は 403', async () => {
    const sent = await insertBroadcast({ status: 'sent' });
    expect((await call('PUT', `/api/broadcasts/${sent.id}`, { bearer: OWNER, json: { title: 'x' } })).json().error).toBe(
      'Only draft or scheduled broadcasts can be updated',
    );
    expect((await call('PUT', '/api/broadcasts/none', { bearer: OWNER, json: {} })).status).toBe(404);
    const staff = await createStaff({ role: 'staff' });
    const draft = await insertBroadcast();
    expect((await call('PUT', `/api/broadcasts/${draft.id}`, { bearer: staff.apiKey, json: { scheduledAt: '2030-01-01' } })).status).toBe(403);
  });

  it('月間上限があるあいだ、今月の全員配信は消せず編集もできない', async () => {
    setEnv({ QUOTA_MONTHLY_MESSAGES_MAX: '1000' });
    const locked = await insertBroadcast({ status: 'sent', lineRequestId: 'req', sentAt: new Date().toISOString().replace('Z', '+09:00') });
    expect((await call('DELETE', `/api/broadcasts/${locked.id}`, { bearer: OWNER })).json()).toEqual({ success: false, error: 'usage_record_locked' });
    expect((await call('PUT', `/api/broadcasts/${locked.id}`, { bearer: OWNER, json: {} })).status).toBe(403);
    const other = await insertBroadcast();
    expect((await call('DELETE', `/api/broadcasts/${other.id}`, { bearer: OWNER })).json()).toEqual({ success: true, data: null });
    expect((await call('DELETE', '/api/broadcasts/none', { bearer: OWNER })).status).toBe(200);
  });
});

describe('POST /api/broadcasts/:id/send', () => {
  it('全員配信は broadcast API で送り、追従数を success_count にして sent、insight の行を作る', async () => {
    await createFriend({ isFollowing: 1 });
    await createFriend({ isFollowing: 1 });
    await createFriend({ isFollowing: 0 });
    const row = await insertBroadcast();
    lineApi.on('POST', '/v2/bot/message/broadcast', { json: {}, headers: { 'x-line-request-id': 'req-1' } });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'sent', totalCount: 2, successCount: 2, lineRequestId: 'req-1' });
    const sent = lineApi.calls('POST', '/v2/bot/message/broadcast');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers['x-line-retry-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await testDb().select().from(broadcastInsights)).toHaveLength(1);
    // 宛先ごとの記録は書かない（自前の月間上限は success_count で数える）
    expect(await logsFor(row.id)).toHaveLength(0);
    expect((await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER })).status).toBe(409);
  });

  it('tag は multicast で送り、messages_log に配信とアカウントを残す', async () => {
    const account = await createLineAccount();
    const tag = await createTag();
    const f1 = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
    const f2 = await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    await tagFriend(f1.id, tag.id);
    await tagFriend(f2.id, tag.id);
    const row = await insertBroadcast({ targetType: 'tag', targetTagId: tag.id, lineAccountId: account.id });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const multicast = lineApi.calls('POST', '/v2/bot/message/multicast');
    expect(multicast).toHaveLength(1);
    expect(multicast[0]!.json().to).toEqual([f1.lineUserId]);
    expect(multicast[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    const logs = await logsFor(row.id);
    expect(logs).toMatchObject([{ friendId: f1.id, source: 'broadcast', lineAccountId: account.id, deliveryType: null }]);
    expect((await getRow(row.id)).aggregationUnit).toBe(`bcast_${row.id.slice(0, 8)}`);
  });

  it('LINE の結果が分からない失敗は sent と last_error にして再送しない（draft に戻さない）', async () => {
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast();
    lineApi.on('POST', '/v2/bot/message/broadcast', { status: 500, json: { message: 'oops' } });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(502);
    const after = await getRow(row.id);
    expect(after.status).toBe('sent');
    expect(after.lastError).toContain('重複配信を避けるため');
  });

  it('LINE が確かに拒否したら draft に戻す', async () => {
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast();
    lineApi.on('POST', '/v2/bot/message/broadcast', { status: 400, json: { message: 'bad' } });
    expect((await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER })).status).toBe(502);
    expect((await getRow(row.id)).status).toBe('draft');
  });

  it('月間上限の 429 は draft に戻して理由と通知を残し、自動で送り直さない', async () => {
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast({ status: 'scheduled', scheduledAt: '2020-01-01T00:00:00+09:00' });
    lineApi.on('POST', '/v2/bot/message/broadcast', monthlyLimitReply());
    expect((await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER })).status).toBe(502);
    const after = await getRow(row.id);
    expect(after.status).toBe('draft');
    expect(after.lastError).toContain('クォータ超過 (429)');
    expect((await testDb().select().from(notifications)).map((n) => n.metadata)).toEqual([expect.stringContaining('upstream-429')]);
    // cron も拾わない
    await processScheduledBroadcasts(await jobCtx());
    expect(lineApi.calls('POST', '/v2/bot/message/broadcast')).toHaveLength(1);
  });

  it('tag の最初のバッチで月間上限の 429 なら draft に戻す', async () => {
    const tag = await createTag();
    const f = await createFriend({ isFollowing: 1 });
    await tagFriend(f.id, tag.id);
    const row = await insertBroadcast({ targetType: 'tag', targetTagId: tag.id });
    lineApi.on('POST', '/v2/bot/message/multicast', monthlyLimitReply());
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.json()).toEqual({ success: false, error: 'LINEの月間配信上限に達したため、残りの配信を停止しました。' });
    expect(await getRow(row.id)).toMatchObject({ status: 'draft', lastError: expect.stringContaining('下書きに戻しました') });
  });

  it('LINE プランの残りが足りなければ 403 line_plan_quota_insufficient', async () => {
    await createFriend({ isFollowing: 1 });
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast();
    lineApi.on('GET', '/v2/bot/message/quota', { json: { type: 'limited', value: 100 } });
    lineApi.on('GET', '/v2/bot/message/quota/consumption', { json: { totalUsage: 99 } });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.json()).toEqual({ success: false, error: 'line_plan_quota_insufficient' });
    expect(res.status).toBe(403);
    expect((await getRow(row.id)).status).toBe('draft');
    expect(lineApi.calls('POST', '/v2/bot/message/broadcast')).toHaveLength(0);
  });

  it('自前の上限を超えていれば 403 quota_exceeded', async () => {
    setEnv({ QUOTA_FRIENDS_MAX: '1' });
    await createFriend({ isFollowing: 1 });
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast();
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(403);
    expect(res.json()).toMatchObject({ success: false, error: 'quota_exceeded', quota: { exceeded: true } });
  });

  it('送信元が未指定でアカウントがあれば 400 と last_error', async () => {
    await createLineAccount();
    const row = await insertBroadcast();
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(400);
    expect((await getRow(row.id)).lastError).toBe('送信元が未指定のため停止しました。送信元と配信状況を確認してください。');
  });

  it('差し込みつきは 202 で queue に入れ、裏で1人ずつ名前を入れて push する', async () => {
    const account = await createLineAccount();
    const f = await createFriend({ lineAccountId: account.id, isFollowing: 1, displayName: '山田' });
    const row = await insertBroadcast({ lineAccountId: account.id, messageContent: '{{name}}さん' });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(202);
    expect(res.json()).toMatchObject({ success: true, data: { id: row.id, status: 'sending', totalCount: 1 }, queued: true });
    await flushWaitUntil();
    const push = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push.map((p) => p.json().messages[0].text)).toEqual(['山田さん']);
    expect((await getRow(row.id)).status).toBe('sent');
    expect(await logsFor(row.id)).toMatchObject([{ friendId: f.id, lineAccountId: account.id }]);
  });

  it('保存したセグメント条件で送る（直したもの）。segment に条件が無ければ 400', async () => {
    const account = await createLineAccount();
    const hit = await createFriend({ lineAccountId: account.id, isFollowing: 1, refCode: 'camp' });
    await createFriend({ lineAccountId: account.id, isFollowing: 1, refCode: 'other' });
    await createFriend({ lineAccountId: account.id, isFollowing: 0, refCode: 'camp' });
    const empty = await insertBroadcast({ lineAccountId: account.id, targetType: 'segment' });
    expect((await call('POST', `/api/broadcasts/${empty.id}/send`, { bearer: OWNER })).json().error).toBe(
      'segmentConditions is required when targetType is "segment"',
    );
    const row = await insertBroadcast({
      lineAccountId: account.id,
      targetType: 'segment',
      segmentConditions: JSON.stringify({ operator: 'AND', rules: [{ type: 'ref_code', value: 'camp' }] }),
    });
    expect((await call('GET', `/api/broadcasts/${row.id}/preview-count`, { bearer: OWNER })).json().data).toEqual({ count: 1 });
    expect((await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER })).status).toBe(202);
    await flushWaitUntil();
    const multicast = lineApi.calls('POST', '/v2/bot/message/multicast');
    expect(multicast.map((m) => m.json().to)).toEqual([[hit.lineUserId]]);
    expect(await getRow(row.id)).toMatchObject({ status: 'sent', successCount: 1, totalCount: 1 });
  });

  it('重複除外は 202 で queue に入れ、アカウントごとのトークンで送って記録に送ったアカウントを残す', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const same = 'https://profile.line-scdn.net/' + 'y'.repeat(80);
    const fa = await createFriend({ lineAccountId: a.id, isFollowing: 1, pictureUrl: same });
    const fb = await createFriend({ lineAccountId: b.id, isFollowing: 1, pictureUrl: same });
    const fb2 = await createFriend({ lineAccountId: b.id, isFollowing: 1 });
    const row = await insertBroadcast({ targetType: 'multi-account-dedup', accountIds: JSON.stringify([a.id, b.id]), dedupPriority: JSON.stringify([a.id]) });
    const res = await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: OWNER });
    expect(res.status).toBe(202);
    expect(res.json().data).toEqual({ id: row.id, status: 'sending', totalCount: 2 });
    await flushWaitUntil();
    const calls = lineApi.calls('POST', '/v2/bot/message/multicast');
    expect(calls.map((m) => [m.headers.authorization, m.json().to])).toEqual([
      [`Bearer ${a.channelAccessToken}`, [fa.lineUserId]],
      [`Bearer ${b.channelAccessToken}`, [fb2.lineUserId]],
    ]);
    const logs = await logsFor(row.id);
    expect(logs.map((l) => [l.friendId, l.lineAccountId]).sort()).toEqual([[fa.id, a.id], [fb2.id, b.id]].sort());
    expect(await getRow(row.id)).toMatchObject({ status: 'sent', successCount: 2, totalCount: 2, dedupProgress: null });
    expect(fb).toBeTruthy();
  });

  it('staff は 403、未認証は 401', async () => {
    const row = await insertBroadcast();
    const staff = await createStaff({ role: 'staff' });
    expect((await call('POST', `/api/broadcasts/${row.id}/send`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('POST', `/api/broadcasts/${row.id}/send`)).status).toBe(401);
    const admin = await createStaff({ role: 'admin' });
    expect((await call('POST', '/api/broadcasts/none/send', { bearer: admin.apiKey })).status).toBe(404);
  });
});

describe('POST /api/broadcasts/:id/send-segment', () => {
  it('条件を保存して 202、queue が条件の友だちだけに送る', async () => {
    const tag = await createTag();
    const a = await createFriend({ isFollowing: 1 });
    await createFriend({ isFollowing: 1 });
    await tagFriend(a.id, tag.id);
    const row = await insertBroadcast();
    const conditions = { operator: 'AND', rules: [{ type: 'tag_exists', value: tag.id }] };
    const res = await call('POST', `/api/broadcasts/${row.id}/send-segment`, { bearer: OWNER, json: { conditions } });
    expect(res.status).toBe(202);
    expect(res.json()).toMatchObject({ queued: true, message: 'Broadcast queued for batch processing by Cron', data: { segmentConditions: conditions } });
    await flushWaitUntil();
    expect(lineApi.calls('POST', '/v2/bot/message/multicast').map((m) => m.json().to)).toEqual([[a.lineUserId]]);
  });

  it('条件の誤りは 400、staff は 403', async () => {
    const row = await insertBroadcast();
    expect((await call('POST', `/api/broadcasts/${row.id}/send-segment`, { bearer: OWNER, json: {} })).json().error).toBe(
      'conditions with operator and rules array is required',
    );
    const staff = await createStaff({ role: 'staff' });
    expect((await call('POST', `/api/broadcasts/${row.id}/send-segment`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
  });
});

describe('POST /api/broadcasts/:id/test-send', () => {
  it('テスト受信者へだけ【テスト配信】付きで push し、delivery_type=test で残す', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await testDb().insert(accountSettings).values({ id: crypto.randomUUID(), lineAccountId: account.id, key: 'test_recipients', value: JSON.stringify([friend.id]) });
    const row = await insertBroadcast({ lineAccountId: account.id });
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/broadcasts/${row.id}/test-send`, { bearer: staff.apiKey });
    expect(res.json()).toEqual({ success: true, sent: 1, failed: 0 });
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toBe('【テスト配信】\nこんにちは');
    const [log] = await testDb().select().from(messagesLog);
    expect(log).toMatchObject({ deliveryType: 'test', broadcastId: null, source: 'broadcast', lineAccountId: account.id });
    expect((await getRow(row.id)).status).toBe('draft');
  });

  it('下書き以外とアカウント無しは 400', async () => {
    const sent = await insertBroadcast({ status: 'scheduled' });
    expect((await call('POST', `/api/broadcasts/${sent.id}/test-send`, { bearer: OWNER })).json().error).toBe('Only draft broadcasts can be test-sent');
    const noAccount = await insertBroadcast();
    expect((await call('POST', `/api/broadcasts/${noAccount.id}/test-send`, { bearer: OWNER })).json().error).toBe('Broadcast has no line_account_id');
  });
});

describe('進み具合・insight・見積り', () => {
  it('progress は状態と数、無ければ 404 Not found', async () => {
    const row = await insertBroadcast({ totalCount: 5, successCount: 2, batchOffset: 2 });
    expect((await call('GET', `/api/broadcasts/${row.id}/progress`, { bearer: OWNER })).json().data).toEqual({
      status: 'draft',
      totalCount: 5,
      successCount: 2,
      batchOffset: 2,
    });
    expect((await call('GET', '/api/broadcasts/none/progress', { bearer: OWNER })).json()).toEqual({ success: false, error: 'Not found' });
  });

  it('insight が無ければ data:null と message。fetch-insight は未送信なら 400、全員配信は message event で取る', async () => {
    const draft = await insertBroadcast();
    expect((await call('GET', `/api/broadcasts/${draft.id}/insight`, { bearer: OWNER })).json()).toEqual({
      success: true,
      data: null,
      message: 'Insight not yet available',
    });
    expect((await call('POST', `/api/broadcasts/${draft.id}/fetch-insight`, { bearer: OWNER })).json().error).toBe('Broadcast has not been sent yet');
    const sent = await insertBroadcast({ status: 'sent', lineRequestId: 'req-9', sentAt: '2026-11-01T10:00:00.000+09:00' });
    lineApi.on('GET', '/v2/bot/insight/message/event', { json: { overview: { delivered: 10, uniqueImpression: 5, uniqueClick: 2, uniqueMediaPlayed: null } } });
    const res = await call('POST', `/api/broadcasts/${sent.id}/fetch-insight`, { bearer: OWNER });
    expect(res.json().data).toEqual({ delivered: 10, uniqueImpression: 5, uniqueClick: 2, uniqueMediaPlayed: null, openRate: 0.5, clickRate: 0.2 });
    expect((await call('GET', `/api/broadcasts/${sent.id}/insight`, { bearer: OWNER })).json().data).toMatchObject({ status: 'ready', delivered: 10 });
  });

  it('per-account-stats はアカウントが無ければ []、あれば送信数', async () => {
    const none = await insertBroadcast();
    expect((await call('GET', `/api/broadcasts/${none.id}/per-account-stats`, { bearer: OWNER })).json().data).toEqual([]);
    const account = await createLineAccount({ name: '本店' });
    const friend = await createFriend({ lineAccountId: account.id });
    const row = await insertBroadcast({ lineAccountId: account.id });
    await testDb().insert(messagesLog).values({ id: crypto.randomUUID(), friendId: friend.id, direction: 'outgoing', messageType: 'text', content: 'x', broadcastId: row.id });
    expect((await call('GET', `/api/broadcasts/${row.id}/per-account-stats`, { bearer: OWNER })).json().data).toEqual([
      { accountId: account.id, accountName: '本店', sent: 1, uniqueImpression: null, uniqueClick: null },
    ]);
  });

  it('preview-count は all でアカウント指定のとき NULL の古い行も数える', async () => {
    const account = await createLineAccount();
    await createFriend({ lineAccountId: account.id, isFollowing: 1 });
    await createFriend({ lineAccountId: null, isFollowing: 1 });
    const row = await insertBroadcast({ lineAccountId: account.id });
    expect((await call('GET', `/api/broadcasts/${row.id}/preview-count`, { bearer: OWNER })).json().data).toEqual({ count: 2 });
    expect((await call('GET', '/api/broadcasts/none/preview-count', { bearer: OWNER })).status).toBe(404);
  });

  it('POST /api/segments/count は数を返し、誤りは 400', async () => {
    await createFriend({ refCode: 'a', isFollowing: 1 });
    await createFriend({ refCode: 'b', isFollowing: 1 });
    const res = await call('POST', '/api/segments/count', { bearer: OWNER, json: { conditions: { operator: 'OR', rules: [{ type: 'ref_code', value: 'a' }] } } });
    expect(res.json()).toEqual({ success: true, count: 1 });
    expect((await call('POST', '/api/segments/count', { bearer: OWNER, json: { conditions: { rules: [{ type: 'bad' }] } } })).json()).toEqual({
      success: false,
      error: 'Invalid segment conditions',
    });
    expect((await call('POST', '/api/segments/count', { json: {} })).status).toBe(401);
  });
});

describe('POST /api/segments/count と送信の宛先', () => {
  it('送信と同じく追従中だけを数え、数えた人数と queue の送り先が一致する', async () => {
    const account = await createLineAccount();
    const tag = 'tag-seg-' + crypto.randomUUID();
    await testDb().insert(tags).values({ id: tag, name: 'seg' });
    const following = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
    const blocked = await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    const otherAccount = await createFriend({ lineAccountId: (await createLineAccount()).id, isFollowing: 1 });
    for (const f of [following, blocked, otherAccount]) await testDb().insert(friendTags).values({ friendId: f.id, tagId: tag });
    const conditions = { operator: 'AND', rules: [{ type: 'tag_exists', value: tag }] };

    const res = await call('POST', '/api/segments/count', { bearer: OWNER, json: { conditions, accountId: account.id } });
    expect(res.json()).toEqual({ success: true, count: 1 });
    const all = await call('POST', '/api/segments/count', { bearer: OWNER, json: { conditions } });
    expect(all.json()).toEqual({ success: true, count: 2 });

    const audience = await selectAudience(
      queuedAudienceParts({ segmentConditions: JSON.stringify(conditions), lineAccountId: account.id, targetType: 'all', targetTagId: null }),
    );
    expect(audience.map((a) => a.id)).toEqual([following.id]);
  });
});

describe('POST /api/broadcasts/dedup-preview', () => {
  it('同じ人を優先順の高いアカウントに1人だけ割り当てる', async () => {
    const a = await createLineAccount({ name: 'A' });
    const b = await createLineAccount({ name: 'B' });
    await createFriend({ lineAccountId: a.id, isFollowing: 1, pictureUrl: 'https://profile.line-scdn.net/' + 'x'.repeat(80) });
    await createFriend({ lineAccountId: b.id, isFollowing: 1, pictureUrl: 'https://profile.line-scdn.net/' + 'x'.repeat(80) });
    await createFriend({ lineAccountId: b.id, isFollowing: 1 });
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', '/api/broadcasts/dedup-preview', { bearer: staff.apiKey, json: { accountIds: [a.id, b.id], dedupPriority: [b.id] } });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ totalSelected: 3, uniqueRecipients: 2, reduction: 1 });
    expect(data.perAccount).toEqual([
      expect.objectContaining({ accountId: a.id, accountName: 'A', selectedCount: 1, sendCount: 0, excludedToHigherPriority: 1 }),
      expect.objectContaining({ accountId: b.id, selectedCount: 2, sendCount: 2 }),
    ]);
    expect(data.perAccount[0].recipients).toBeUndefined();
  });

  it('入力の誤りは 400', async () => {
    expect((await call('POST', '/api/broadcasts/dedup-preview', { bearer: OWNER, json: { accountIds: 'x' } })).json().error).toBe(
      'accountIds: array of strings required',
    );
  });
});

describe('定期実行', () => {
  it('予約配信は2本の cron が重なっても1回だけ送る', async () => {
    await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast({ status: 'scheduled', scheduledAt: '2020-01-01T00:00:00+09:00' });
    await insertBroadcast({ status: 'scheduled', scheduledAt: '2999-01-01T00:00:00+09:00' });
    const [c1, c2] = await Promise.all([jobCtx(), jobCtx()]);
    await Promise.all([processScheduledBroadcasts(c1), processScheduledBroadcasts(c2)]);
    expect(lineApi.calls('POST', '/v2/bot/message/broadcast')).toHaveLength(1);
    expect((await getRow(row.id)).status).toBe('sent');
  });

  it('queue は2本が重なっても batch_offset の claim で1回だけ送る', async () => {
    const tag = await createTag();
    const f = await createFriend({ isFollowing: 1 });
    await tagFriend(f.id, tag.id);
    const row = await insertBroadcast({
      status: 'sending',
      targetType: 'tag',
      targetTagId: tag.id,
      segmentConditions: JSON.stringify({ operator: 'AND', rules: [{ type: 'tag_exists', value: tag.id }] }),
    });
    const [c1, c2] = await Promise.all([jobCtx(), jobCtx()]);
    await Promise.all([processQueuedBroadcasts(c1), processQueuedBroadcasts(c2)]);
    expect(lineApi.calls('POST', '/v2/bot/message/multicast')).toHaveLength(1);
    expect(await getRow(row.id)).toMatchObject({ status: 'sent', successCount: 1 });
  });

  it('queue の途中で月間上限の 429 が返ったら位置を保存して送り直すことをせず、draft に戻す', async () => {
    const f = await createFriend({ isFollowing: 1 });
    const row = await insertBroadcast({ status: 'sending', segmentConditions: JSON.stringify({ operator: 'AND', rules: [] }) });
    lineApi.on('POST', '/v2/bot/message/multicast', monthlyLimitReply());
    await processQueuedBroadcasts(await jobCtx());
    await processQueuedBroadcasts(await jobCtx());
    expect(lineApi.calls('POST', '/v2/bot/message/multicast')).toHaveLength(1);
    expect(await getRow(row.id)).toMatchObject({ status: 'draft', batchOffset: 0, batchLockAt: null });
    expect(f).toBeTruthy();
  });

  it('recoverStalledBroadcasts は 30 分止まった未着手のロックを外し、新しいロックは残す', async () => {
    const now = new Date('2026-11-26T03:00:00Z');
    const stale = await insertBroadcast({ status: 'sending', batchOffset: -1, segmentConditions: '{}', batchLockAt: '2026-11-26T11:00:00.000' });
    const fresh = await insertBroadcast({ status: 'sending', batchOffset: -1, segmentConditions: '{}', batchLockAt: '2026-11-26T11:55:00.000' });
    await recoverStalledBroadcasts(await jobCtx(now));
    expect((await getRow(stale.id)).batchOffset).toBe(0);
    expect((await getRow(fresh.id)).batchOffset).toBe(-1);
  });

  it('processInsightFetch は送ってから3日たった pending を取って ready にする', async () => {
    resetInsightThrottle();
    const row = await insertBroadcast({ status: 'sent', lineRequestId: 'req', sentAt: '2026-11-01T10:00:00.000+09:00' });
    const young = await insertBroadcast({ status: 'sent', lineRequestId: 'req2', sentAt: '2026-11-25T10:00:00.000+09:00' });
    await testDb().insert(broadcastInsights).values([
      { id: crypto.randomUUID(), broadcastId: row.id, status: 'pending' },
      { id: crypto.randomUUID(), broadcastId: young.id, status: 'pending' },
    ]);
    lineApi.on('GET', '/v2/bot/insight/message/event', { json: { overview: { delivered: 4, uniqueImpression: 1 } } });
    await processInsightFetch(await jobCtx(new Date('2026-11-26T00:00:00Z')));
    const rows = await testDb().select().from(broadcastInsights);
    expect(rows.find((r) => r.broadcastId === row.id)).toMatchObject({ status: 'ready', delivered: 4, openRate: 0.25 });
    expect(rows.find((r) => r.broadcastId === young.id)!.status).toBe('pending');
  });

  it('runLogRetention は保持日数を超えた行を R2 に退避して消す', async () => {
    setEnv({ LOG_RETENTION_DAYS: '30' });
    const friend = await createFriend();
    await testDb().insert(messagesLog).values([
      { id: 'old', friendId: friend.id, direction: 'outgoing', messageType: 'text', content: 'a', createdAt: '2026-01-01T00:00:00.000' },
      { id: 'new', friendId: friend.id, direction: 'outgoing', messageType: 'text', content: 'b', createdAt: '2026-11-25T00:00:00.000' },
    ]);
    const puts: Array<{ key: string; body: string }> = [];
    const result = await runLogRetention(await jobCtx(new Date('2026-11-26T00:00:00Z')), { put: async (key: string, body: unknown) => void puts.push({ key, body: String(body) }) } as never);
    expect(result).toEqual({ archived: 1, batches: 1 });
    expect(puts[0]!.key).toBe('archive/messages_log/2026-01-01/old.ndjson');
    expect(JSON.parse(puts[0]!.body.trim())).toMatchObject({ id: 'old', friend_id: friend.id });
    expect((await testDb().select().from(messagesLog)).map((r) => r.id)).toEqual(['new']);
  });
});
