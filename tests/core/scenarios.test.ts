import { friendScenarios, friendTags } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import { LineClient } from '../../src/server/line/client';
import {
  claimFriendScenario,
  computeNextDeliveryAt,
  enrollAndPushFirstStep,
  enrollFriendInScenario,
  evaluateCondition,
  listFriendAddScenarios,
  processStepDeliveries,
  pushImmediateFirstStep,
  recoverStuckDeliveries,
  resolveScenarioDeliveryFriend,
  shiftedToJstString,
} from '../../src/server/scenarios';
import { createFriend, createLineAccount, lineApi, monthlyLimitReply, testDb } from '../helpers';
import { createScenario, createStep, createTag, createTemplate, enrollmentsOf, getEnrollment, jobContext, outgoingLogs } from './fixtures';

const PUSH = '/v2/bot/message/push';
const minutes = (n: number) => n * 60_000;

async function setup() {
  const account = await createLineAccount();
  const friend = await createFriend({ lineAccountId: account.id });
  return { account, friend };
}

describe('enrollFriendInScenario', () => {
  it('current_step_order は -1 で始め、next_delivery_at は最初のステップの予定', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { stepOrder: 1, delayMinutes: 30 });
    const before = Date.now();
    const row = (await enrollFriendInScenario(friend.id, scenario.id))!;
    expect(row).toMatchObject({ currentStepOrder: -1, status: 'active' });
    expect(row.nextDeliveryAt).toMatch(/\+09:00$/);
    const due = new Date(row.nextDeliveryAt!).getTime();
    expect(due).toBeGreaterThanOrEqual(before + minutes(30) - 1000);
    expect(due).toBeLessThanOrEqual(Date.now() + minutes(30));
    expect(row.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/);
  });

  it('完了していない登録があれば null。ステップが無ければ completed で入れる。シナリオが無ければ null', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    expect(await enrollFriendInScenario(friend.id, scenario.id)).not.toBeNull();
    expect(await enrollFriendInScenario(friend.id, scenario.id)).toBeNull();
    const empty = await createScenario();
    expect(await enrollFriendInScenario(friend.id, empty.id)).toMatchObject({ status: 'completed', nextDeliveryAt: null });
    expect(await enrollFriendInScenario(friend.id, 'missing')).toBeNull();
  });
});

describe('computeNextDeliveryAt', () => {
  const enrolledAt = new Date('2026-03-10T10:00:00.000Z'); // シフト済み = JST 10:00
  const step = { delayMinutes: 15, offsetDays: 1, offsetMinutes: 30, deliveryTime: '09:30' };
  it('relative・elapsed・absolute_time', () => {
    const ctx = { enrolledAt, previousDeliveredAt: new Date('2026-03-11T00:00:00.000Z'), now: enrolledAt };
    expect(shiftedToJstString(computeNextDeliveryAt('relative', step, ctx))).toBe('2026-03-11T00:15:00.000+09:00');
    expect(shiftedToJstString(computeNextDeliveryAt('elapsed', step, ctx))).toBe('2026-03-11T10:30:00.000+09:00');
    expect(shiftedToJstString(computeNextDeliveryAt('absolute_time', step, ctx))).toBe('2026-03-11T09:30:00.000+09:00');
    // 過去の時刻は今に寄せる
    const late = { ...ctx, now: new Date('2026-03-12T00:00:00.000Z') };
    expect(computeNextDeliveryAt('absolute_time', step, late)).toEqual(late.now);
  });
});

describe('processStepDeliveries', () => {
  it('step_order=0 しか無いシナリオでも送って完了する（-1 で始める理由）', async () => {
    const { account, friend } = await setup();
    const scenario = await createScenario();
    const step = await createStep(scenario.id, { stepOrder: 0, messageContent: 'こんにちは {{name}}' });
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;

    const result = await processStepDeliveries(await jobContext());
    expect(result).toMatchObject({ sent: 1, attempted: 1 });
    const push = lineApi.calls('POST', PUSH)[0]!;
    expect(push.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(push.json()).toEqual({ to: friend.lineUserId, messages: [{ type: 'text', text: `こんにちは ${friend.displayName}` }] });
    expect(push.headers['x-line-retry-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'completed', nextDeliveryAt: null });
    const [log] = await outgoingLogs(friend.id);
    expect(log).toMatchObject({ source: 'scenario', scenarioStepId: step.id, lineAccountId: account.id, deliveryType: null });
  });

  it('ステップを順に進め、次の予定は今 + delay（±5 分の揺らぎ）。最後で完了', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    const s1 = await createStep(scenario.id, { stepOrder: 1, messageContent: 'one' });
    await createStep(scenario.id, { stepOrder: 5, delayMinutes: 60, messageContent: 'two' });
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;

    const now = new Date();
    await processStepDeliveries(await jobContext(now));
    const after1 = await getEnrollment(fs.id);
    expect(after1).toMatchObject({ status: 'active', currentStepOrder: s1.stepOrder });
    const next = new Date(after1.nextDeliveryAt!).getTime();
    expect(next).toBeGreaterThanOrEqual(now.getTime() + minutes(55));
    expect(next).toBeLessThanOrEqual(now.getTime() + minutes(64));

    // まだ時刻が来ていない
    await processStepDeliveries(await jobContext(now));
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);

    await processStepDeliveries(await jobContext(new Date(now.getTime() + minutes(70))));
    expect(lineApi.calls('POST', PUSH).map((r) => r.json().messages[0].text)).toEqual(['one', 'two']);
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'completed' });
  });

  it('2つの実行が重なっても claim で1回だけ送る', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    await enrollFriendInScenario(friend.id, scenario.id);
    const [a, b] = await Promise.all([processStepDeliveries(await jobContext()), processStepDeliveries(await jobContext())]);
    expect(a.sent + b.sent).toBe(1);
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
    expect(await outgoingLogs(friend.id)).toHaveLength(1);
  });

  it('claim は active で step が期待どおりのときだけ取れる', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;
    expect(await claimFriendScenario(fs.id, 0)).toBe(false);
    expect(await claimFriendScenario(fs.id, -1)).toBe(true);
    expect(await claimFriendScenario(fs.id, -1)).toBe(false);
  });

  it('送信が落ちたら delivering のまま残し、5 分後に同じ retry key で送り直す。409 は成功として進める', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;

    lineApi.once('POST', PUSH, { status: 500, json: { message: 'temporary' } });
    const first = await processStepDeliveries(await jobContext());
    expect(first).toMatchObject({ sent: 0, failed: 1 });
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'delivering' });

    // 5 分たっていなければ戻さない
    expect(await recoverStuckDeliveries({ now: new Date() })).toBe(0);

    lineApi.once('POST', PUSH, { status: 409, json: { message: 'accepted' }, headers: { 'x-line-accepted-request-id': 'prev' } });
    const later = new Date(Date.now() + minutes(6));
    const second = await processStepDeliveries(await jobContext(later));
    expect(second).toMatchObject({ recovered: 1, sent: 1 });
    const keys = lineApi.calls('POST', PUSH).map((r) => r.headers['x-line-retry-key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'completed' });
    expect(await outgoingLogs(friend.id)).toHaveLength(1);
  });

  it('LINE の確定した 4xx は paused。月間上限の 429 はこの回の残りを止める', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;
    lineApi.once('POST', PUSH, { status: 400, json: { message: 'invalid user' } });
    const result = await processStepDeliveries(await jobContext());
    expect(result.paused).toBe(1);
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'paused' });

    const other = await createFriend();
    const otherFriend2 = await createFriend();
    await enrollFriendInScenario(other.id, scenario.id);
    await enrollFriendInScenario(otherFriend2.id, scenario.id);
    lineApi.on('POST', PUSH, monthlyLimitReply());
    const limited = await processStepDeliveries(await jobContext());
    expect(limited).toMatchObject({ attempted: 1, failed: 1, paused: 0 });
  });

  it('追従していなければ completed。アカウントの行が無ければ paused', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id);
    await testDb().update((await import('@schema')).friends).set({ isFollowing: 0 });
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;
    await processStepDeliveries(await jobContext());
    expect(await getEnrollment(fs.id)).toMatchObject({ status: 'completed' });
    expect(lineApi.calls('POST', PUSH)).toHaveLength(0);

    const orphanAccount = await createScenario({ lineAccountId: 'acct-gone' });
    await createStep(orphanAccount.id);
    const legacy = await createFriend({ lineAccountId: null });
    const fs2 = (await enrollFriendInScenario(legacy.id, orphanAccount.id))!;
    await processStepDeliveries(await jobContext());
    expect(await getEnrollment(fs2.id)).toMatchObject({ status: 'paused' });
  });

  it('条件に合わなければ送らず、next_step_on_false へ飛ぶ。到達タグを付ける', async () => {
    const { friend } = await setup();
    const vip = await createTag();
    const reach = await createTag();
    const scenario = await createScenario();
    await createStep(scenario.id, { stepOrder: 1, conditionType: 'tag_exists', conditionValue: vip.id, nextStepOnFalse: 3, messageContent: 'vip only' });
    await createStep(scenario.id, { stepOrder: 2, messageContent: 'skipped by jump' });
    await createStep(scenario.id, { stepOrder: 3, messageContent: 'for everyone', onReachTagId: reach.id });
    const fs = (await enrollFriendInScenario(friend.id, scenario.id))!;

    await processStepDeliveries(await jobContext());
    expect(lineApi.calls('POST', PUSH)).toHaveLength(0);
    expect(await getEnrollment(fs.id)).toMatchObject({ currentStepOrder: 2, status: 'active' });

    await processStepDeliveries(await jobContext(new Date(Date.now() + minutes(10))));
    expect(lineApi.calls('POST', PUSH).map((r) => r.json().messages[0].text)).toEqual(['for everyone']);
    const tagged = await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id));
    expect(tagged.map((t) => t.tagId)).toEqual([reach.id]);
  });

  it('テンプレートを参照するステップは templates の本文と template_id_at_send を残す', async () => {
    const { friend } = await setup();
    const tpl = await createTemplate({ messageContent: 'テンプレの {{name}}' });
    const scenario = await createScenario();
    await createStep(scenario.id, { templateId: tpl.id, messageContent: 'unused' });
    await enrollFriendInScenario(friend.id, scenario.id);
    await processStepDeliveries(await jobContext());
    expect(lineApi.last()!.json().messages[0].text).toBe(`テンプレの ${friend.displayName}`);
    expect((await outgoingLogs(friend.id))[0]!.templateIdAtSend).toBe(tpl.id);
  });
});

describe('evaluateCondition と送り先', () => {
  it('同じ user_id の別アカウントの行のタグも見る。値が空・未知の型・JSON 不正は不一致', async () => {
    const a = await createFriend({ userId: 'user-1' });
    const b = await createFriend({ userId: 'user-1', metadata: JSON.stringify({ plan: 'gold' }) });
    const tag = await createTag();
    await testDb().insert(friendTags).values({ friendId: b.id, tagId: tag.id });
    expect(await evaluateCondition(a.id, { conditionType: 'tag_exists', conditionValue: tag.id })).toBe(true);
    expect(await evaluateCondition(a.id, { conditionType: 'tag_not_exists', conditionValue: tag.id })).toBe(false);
    expect(await evaluateCondition(a.id, { conditionType: 'tag_not_exists', conditionValue: '' })).toBe(false);
    expect(await evaluateCondition(a.id, { conditionType: 'mystery', conditionValue: 'x' })).toBe(false);
    expect(await evaluateCondition(a.id, { conditionType: 'metadata_equals', conditionValue: '{"key":"plan","value":"gold"}' })).toBe(true);
    expect(await evaluateCondition(a.id, { conditionType: 'metadata_equals', conditionValue: '{"key":"plan"}' })).toBe(false);
    expect(await evaluateCondition(a.id, { conditionType: 'metadata_not_equals', conditionValue: '{bad' })).toBe(false);
    expect(await evaluateCondition(a.id, { conditionType: null, conditionValue: null })).toBe(true);
  });

  it('シナリオのアカウントの行へ送る。結ばれた行が追従していなければ null', async () => {
    const acc1 = await createLineAccount();
    const acc2 = await createLineAccount();
    const enrolled = await createFriend({ lineAccountId: acc1.id, userId: 'u-x' });
    const linked = await createFriend({ lineAccountId: acc2.id, userId: 'u-x' });
    expect((await resolveScenarioDeliveryFriend(enrolled, acc2.id))?.id).toBe(linked.id);
    expect((await resolveScenarioDeliveryFriend(enrolled, null))?.id).toBe(enrolled.id);
    const alone = await createFriend({ lineAccountId: acc1.id });
    expect(await resolveScenarioDeliveryFriend(alone, acc2.id)).toBeNull();
  });

  it('listFriendAddScenarios はアカウントの合うものだけ', async () => {
    const acc = await createLineAccount();
    const mine = await createScenario({ triggerType: 'friend_add', lineAccountId: acc.id });
    const global = await createScenario({ triggerType: 'friend_add' });
    await createScenario({ triggerType: 'friend_add', lineAccountId: 'other' });
    await createScenario({ triggerType: 'friend_add', isActive: 0 });
    expect((await listFriendAddScenarios(acc.id)).map((s) => s.id).sort()).toEqual([mine.id, global.id].sort());
  });
});

describe('pushImmediateFirstStep', () => {
  it('follow の reply で step 1 を送り、cron が同じステップを送らないよう進める', async () => {
    const { friend } = await setup();
    const scenario = await createScenario({ triggerType: 'friend_add' });
    await createStep(scenario.id, { stepOrder: 0, messageContent: 'welcome' });
    await createStep(scenario.id, { stepOrder: 1, delayMinutes: 60, messageContent: 'later' });
    const enrollment = (await enrollFriendInScenario(friend.id, scenario.id))!;

    const sent = await pushImmediateFirstStep(friend.id, scenario.id, {}, {
      enrollment,
      reply: { client: new LineClient('webhook-token'), replyToken: 'rt-1' },
      skipCooldown: true,
    });
    expect(sent).toBe(true);
    expect(lineApi.calls('POST', '/v2/bot/message/reply')[0]!.json()).toEqual({ replyToken: 'rt-1', messages: [{ type: 'text', text: 'welcome' }] });
    expect(await getEnrollment(enrollment.id)).toMatchObject({ status: 'active', currentStepOrder: 0 });
    expect((await outgoingLogs(friend.id))[0]).toMatchObject({ deliveryType: 'reply', source: 'scenario' });

    await processStepDeliveries(await jobContext());
    expect(lineApi.calls('POST', PUSH)).toHaveLength(0);
  });

  it('reply と push の messages_log に友だちの line_account_id を書く', async () => {
    const { account, friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { messageContent: 'hello' });
    const enrollment = (await enrollFriendInScenario(friend.id, scenario.id))!;
    await pushImmediateFirstStep(friend.id, scenario.id, {}, {
      enrollment,
      reply: { client: new LineClient('webhook-token'), replyToken: 'rt-acc' },
      skipCooldown: true,
    });
    expect((await outgoingLogs(friend.id))[0]).toMatchObject({ deliveryType: 'reply', lineAccountId: account.id });

    const other = await createFriend({ lineAccountId: account.id });
    const pushScenario = await createScenario();
    await createStep(pushScenario.id, { messageContent: 'push' });
    await enrollAndPushFirstStep(other.id, pushScenario.id, {});
    expect((await outgoingLogs(other.id))[0]).toMatchObject({ source: 'scenario', lineAccountId: account.id });
  });

  it('reply が失敗したら claim を戻し、cron が push で送る', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { messageContent: 'welcome' });
    const enrollment = (await enrollFriendInScenario(friend.id, scenario.id))!;
    lineApi.once('POST', '/v2/bot/message/reply', { status: 400, json: { message: 'Invalid reply token' } });
    const sent = await pushImmediateFirstStep(friend.id, scenario.id, {}, { enrollment, reply: { client: new LineClient('t'), replyToken: 'used' } });
    expect(sent).toBe(false);
    expect(await getEnrollment(enrollment.id)).toMatchObject({ status: 'active', currentStepOrder: -1 });
    await processStepDeliveries(await jobContext());
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
  });

  it('push は cron と同じ retry key を付け、遅れたステップは送らない。無効なシナリオも送らない', async () => {
    const { account, friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { messageContent: 'now' });
    const { enrolled, sent } = await enrollAndPushFirstStep(friend.id, scenario.id, { accountChannelId: account.channelId });
    expect({ enrolled, sent }).toEqual({ enrolled: true, sent: true });
    const push = lineApi.calls('POST', PUSH)[0]!;
    expect(push.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(push.headers['x-line-retry-key']).toMatch(/^[0-9a-f-]{36}$/);

    const delayed = await createScenario();
    await createStep(delayed.id, { delayMinutes: 10 });
    expect((await enrollAndPushFirstStep(friend.id, delayed.id, {})).sent).toBe(false);

    const inactive = await createScenario({ isActive: 0 });
    await createStep(inactive.id);
    expect((await enrollAndPushFirstStep(friend.id, inactive.id, {})).sent).toBe(false);
  });

  it('every-click はクリックのたびに送るが、60 秒以内の同じステップは送らない', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { messageContent: 'click' });
    expect(await pushImmediateFirstStep(friend.id, scenario.id, {}, { mode: 'every-click' })).toBe(true);
    expect(await pushImmediateFirstStep(friend.id, scenario.id, {}, { mode: 'every-click' })).toBe(false);
    expect(await enrollmentsOf(friend.id)).toHaveLength(1);
    // 61 秒後の再クリックは送る（登録は進んだまま）
    const later = new Date(Date.now() + 61_000);
    expect(await pushImmediateFirstStep(friend.id, scenario.id, {}, { mode: 'every-click', now: later })).toBe(true);
    expect(lineApi.calls('POST', PUSH)).toHaveLength(2);
  });

  it('once で 60 秒以内に別の送信があれば、送らずに進める', async () => {
    const { friend } = await setup();
    const scenario = await createScenario();
    await createStep(scenario.id, { messageContent: 'x' });
    await pushImmediateFirstStep(friend.id, scenario.id, {}, { mode: 'every-click' });
    await testDb().update(friendScenarios).set({ currentStepOrder: -1, status: 'active' });
    expect(await pushImmediateFirstStep(friend.id, scenario.id, {})).toBe(false);
    expect((await enrollmentsOf(friend.id))[0]).toMatchObject({ status: 'completed' });
    expect(lineApi.calls('POST', PUSH)).toHaveLength(1);
  });
});
