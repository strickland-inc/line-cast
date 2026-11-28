// シナリオのステップ配信。5 分ごとの cron から呼ぶ。
//
// push に `X-Line-Retry-Key` を付ける。
// key は (登録, ステップ, 予定時刻) で決まるので、送ったあと進める前に落ちて 5 分後に送り直しても
// LINE が 409 で受け流し、二重に届かない（LINE が key を覚える 24 時間のうち）。
import { lineAccounts } from '@schema';
import { db, eq } from 'void/db';
import { getFriendById, type FriendRow } from '../friends/friends';
import { resolveDefaultLineAccount } from '../line/accounts';
import { LineMonthlyLimitError } from '../line/errors';
import { sendAndLog } from '../line/send';
import { jobClientForAccount, type JobContext } from '../jobs/context';
import { scenarioStepRetryKey } from '../messages/retry-key';
import { deliveryGapMs, jitterDeliveryTime } from '../messages/stealth';
import { getQuotaUsage, quotaConfig, quotaEnabled } from '../quota';
import { addTagToFriend } from '../tags/tags';
import { evaluateCondition, resolveScenarioDeliveryFriend } from './conditions';
import { isPermanentLineDeliveryError, prepareStepMessage } from './prepare';
import {
  advanceFriendScenario,
  claimFriendScenario,
  completeFriendScenario,
  getDueFriendScenarios,
  getScenarioById,
  getScenarioSteps,
  pauseFriendScenario,
  recoverStuckDeliveries,
  type FriendScenarioRow,
  type ScenarioStepRow,
} from './repo';
import { computeNextDeliveryAt, shiftedFromJstString, shiftedToJstString, toShiftedJst, type DeliveryMode, type StepSchedule } from './schedule';

/** Cloudflare の無料プランのサブリクエスト 50 に余裕を残す */
export const MAX_SENDS_PER_CRON = 40;
/** 条件で飛ばす分と失敗も D1 と CPU を使うので数える */
export const MAX_ATTEMPTS_PER_CRON = 40;

export interface StepDeliveryResult {
  recovered: number;
  attempted: number;
  sent: number;
  paused: number;
  failed: number;
}

export type SingleDeliveryOutcome = 'sent' | 'skipped' | 'advanced' | 'completed' | 'paused';

/**
 * 時刻の来た登録を古い順に1件ずつ送る。
 * 1. 5 分止まった `delivering` を戻す
 * 2. 自前の上限（env の QUOTA_*）を超えていれば何もしない。月間上限があれば残りの数までに絞る
 * 3. 1件ごとに 50〜250ms 空ける。送信は最大 40 件、試行も最大 40 件
 * 4. LINE の確定した 4xx は登録を `paused` にする。ほかの失敗は `delivering` のまま残し、5 分後に送り直す
 */
export async function processStepDeliveries(ctx: JobContext): Promise<StepDeliveryResult> {
  const result: StepDeliveryResult = { recovered: 0, attempted: 0, sent: 0, paused: 0, failed: 0 };
  result.recovered = await recoverStuckDeliveries(ctx);
  if (result.recovered > 0) ctx.logger.warn(`[step-delivery] recovered ${result.recovered} stuck 'delivering' enrollment(s)`);

  let budget = MAX_SENDS_PER_CRON;
  const quota = quotaConfig(ctx.env);
  if (quotaEnabled(quota)) {
    const usage = await getQuotaUsage(ctx.now, quota);
    if (usage.exceeded) return result;
    if (usage.monthlyMessages.max > 0) {
      budget = Math.min(budget, usage.monthlyMessages.max - usage.monthlyMessages.used);
      if (budget <= 0) return result;
    }
  }

  const due = await getDueFriendScenarios(ctx.now);
  for (let i = 0; i < due.length; i++) {
    if (result.sent >= budget || result.attempted >= MAX_ATTEMPTS_PER_CRON) break;
    const fs = due[i]!;
    result.attempted++;
    try {
      if (i > 0) await ctx.sleep(deliveryGapMs());
      const outcome = await deliverFriendScenario(ctx, fs);
      if (outcome === 'sent') result.sent++;
      if (outcome === 'paused') result.paused++;
    } catch (error) {
      result.failed++;
      ctx.logger.error(`[step-delivery] friend_scenario ${fs.id} failed`, error);
      if (isPermanentLineDeliveryError(error)) {
        await pauseFriendScenario(fs.id);
        result.paused++;
        continue;
      }
      // 月間上限に達したら、この回の残りは試さない（今月は通らない。登録は 5 分後に戻る）
      if (error instanceof LineMonthlyLimitError) {
        ctx.logger.warn(`[step-delivery] stopped this tick: ${error.reason}`);
        break;
      }
    }
  }
  return result;
}

function nextScheduleFor(ctx: JobContext, fs: FriendScenarioRow, mode: DeliveryMode) {
  const enrolledAt = shiftedFromJstString(fs.startedAt);
  const now = toShiftedJst(ctx.now);
  return (step: StepSchedule): string =>
    shiftedToJstString(jitterDeliveryTime(computeNextDeliveryAt(mode, step, { enrolledAt, previousDeliveredAt: now, now })));
}

async function liffIdForAccount(accountId: string | null): Promise<string | null> {
  if (accountId) {
    const [row] = await db.select({ liffId: lineAccounts.liffId }).from(lineAccounts).where(eq(lineAccounts.id, accountId)).limit(1);
    return row?.liffId ?? null;
  }
  return (await resolveDefaultLineAccount())?.liffId ?? null;
}

/**
 * 登録1件の次のステップを送る。claim が取れなければ 'skipped'（別の cron か即時の送信が取った）。
 * LINE の失敗は投げる（呼び出し側が paused にするか、delivering のまま残す）。
 */
export async function deliverFriendScenario(ctx: JobContext, fs: FriendScenarioRow): Promise<SingleDeliveryOutcome> {
  if (!(await claimFriendScenario(fs.id, fs.currentStepOrder))) return 'skipped';

  const enrolled = await getFriendById(fs.friendId);
  const scenario = enrolled ? await getScenarioById(fs.scenarioId) : null;
  if (!enrolled || !scenario) {
    await completeFriendScenario(fs.id);
    return 'completed';
  }

  const friend: FriendRow | null = await resolveScenarioDeliveryFriend(enrolled, scenario.lineAccountId);
  if (!friend) {
    await pauseFriendScenario(fs.id);
    ctx.logger.warn(`[step-delivery] paused enrollment=${fs.id}: no following friend for scenario account=${scenario.lineAccountId}`);
    return 'paused';
  }
  if (!friend.isFollowing) {
    await completeFriendScenario(fs.id);
    return 'completed';
  }

  const steps = await getScenarioSteps(fs.scenarioId);
  const step = steps.find((s) => s.stepOrder > fs.currentStepOrder);
  if (!step) {
    await completeFriendScenario(fs.id);
    return 'completed';
  }
  const scheduleOf = nextScheduleFor(ctx, fs, scenario.deliveryMode);

  if (step.conditionType && !(await evaluateCondition(fs.friendId, step))) {
    return skipStep(fs, steps, step, scheduleOf);
  }

  const deliveryAccountId = scenario.lineAccountId ?? friend.lineAccountId;
  let client = ctx.defaultLineClient;
  if (deliveryAccountId) {
    const [account] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, deliveryAccountId)).limit(1);
    if (!account) {
      await pauseFriendScenario(fs.id);
      ctx.logger.warn(`[step-delivery] paused enrollment=${fs.id}: missing LINE account=${deliveryAccountId}`);
      return 'paused';
    }
    client = jobClientForAccount(ctx, account);
  }

  const prepared = await prepareStepMessage({
    friend,
    step,
    liffId: () => liffIdForAccount(deliveryAccountId),
    linkAccountId: deliveryAccountId,
    workerUrl: ctx.workerUrl,
  });
  const retryKey = await scenarioStepRetryKey({ friendScenarioId: fs.id, stepId: step.id, scheduledAt: fs.nextDeliveryAt });
  await sendAndLog(
    client,
    { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [prepared.message], retryKey },
    { source: 'scenario', scenarioStepId: step.id, templateIdAtSend: prepared.templateIdAtSend, lineAccountId: deliveryAccountId },
  );

  const next = steps[steps.indexOf(step) + 1];
  if (next) await advanceFriendScenario(fs.id, step.stepOrder, scheduleOf(next));
  else await completeFriendScenario(fs.id);

  // 進めたあとに付ける（送り直しが起きてもタグには響かない）。tag_added のシナリオも
  // オートメーションも起こさない
  if (step.onReachTagId) {
    try {
      await addTagToFriend(friend.id, step.onReachTagId);
    } catch (error) {
      ctx.logger.error(`[scenario] tag attach failed step=${step.id}`, error);
    }
  }
  return 'sent';
}

/** 条件に合わないステップを送らずに飛ばす。`next_step_on_false` があればそこへ、無ければ次へ */
async function skipStep(
  fs: FriendScenarioRow,
  steps: ScenarioStepRow[],
  step: ScenarioStepRow,
  scheduleOf: (step: StepSchedule) => string,
): Promise<SingleDeliveryOutcome> {
  if (step.nextStepOnFalse !== null && step.nextStepOnFalse !== undefined) {
    const jump = steps.find((s) => s.stepOrder === step.nextStepOnFalse);
    if (jump) {
      // 飛び先の1つ手前にする。次の回の find(step_order > current) が飛び先そのものを選ぶ
      await advanceFriendScenario(fs.id, jump.stepOrder - 1, scheduleOf(jump));
      return 'advanced';
    }
  }
  const next = steps[steps.indexOf(step) + 1];
  if (next) {
    await advanceFriendScenario(fs.id, step.stepOrder, scheduleOf(next));
    return 'advanced';
  }
  await completeFriendScenario(fs.id);
  return 'completed';
}
