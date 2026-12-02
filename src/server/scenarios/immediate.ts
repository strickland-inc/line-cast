import { lineAccounts, messagesLog } from '@schema';
import { and, db, eq, gt } from 'void/db';
import { env } from 'void/env';
import { getFriendById } from '../friends/friends';
import { resolveDefaultLineAccount, type LineAccountRow } from '../line/accounts';
import { LineClient } from '../line/client';
import { sendAndLog } from '../line/send';
import { scenarioStepRetryKey } from '../messages/retry-key';
import { getLineAccountByChannelId } from '../tags/account';
import { addTagToFriend } from '../tags/tags';
import { toJstString } from '../time';
import { evaluateCondition } from './conditions';
import { enrollFriendInScenario } from './enroll';
import { prepareStepMessage } from './prepare';
import {
  advanceFriendScenario,
  claimFriendScenario,
  completeFriendScenario,
  findOpenEnrollment,
  getFriendScenarioById,
  getScenarioWithSteps,
  releaseFriendScenarioClaim,
  type ScenarioStepRow,
} from './repo';
import { computeNextDeliveryAt, shiftedToJstString, toShiftedJst } from './schedule';

export interface ImmediatePushContext {
  workerUrl?: string;
  accountChannelId?: string | null;
}

export interface ImmediatePushOptions {
  mode?: 'once' | 'every-click';
  enrollment?: { id: string; currentStepOrder: number } | null;
  targetLineUserId?: string;
  reply?: { client: LineClient; replyToken: string };
  skipCooldown?: boolean;
  now?: Date;
}

const COOLDOWN_MS = 60_000;

async function sentRecently(friendId: string, stepId: string, now: Date): Promise<boolean> {
  const cutoff = toJstString(new Date(now.getTime() - COOLDOWN_MS));
  const [row] = await db
    .select({ id: messagesLog.id })
    .from(messagesLog)
    .where(
      and(
        eq(messagesLog.friendId, friendId),
        eq(messagesLog.scenarioStepId, stepId),
        eq(messagesLog.direction, 'outgoing'),
        gt(messagesLog.createdAt, cutoff),
      ),
    )
    .limit(1);
  return !!row;
}

async function getAccount(id: string): Promise<LineAccountRow | null> {
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, id)).limit(1);
  return row ?? null;
}

export async function pushImmediateFirstStep(
  friendId: string,
  scenarioId: string,
  ctx: ImmediatePushContext,
  options: ImmediatePushOptions = {},
): Promise<boolean> {
  const mode = options.mode ?? 'once';
  const nowDate = options.now ?? new Date();
  let claimedId: string | null = null;
  let sent = false;
  let settleAfterSend: (() => Promise<void>) | null = null;

  try {
    const scenario = await getScenarioWithSteps(scenarioId);
    if (!scenario || !scenario.isActive) return false;
    const steps = scenario.steps;
    if (!steps[0]) return false;

    const enrolledAt = toShiftedJst(nowDate);
    const schedule = (step: ScenarioStepRow) =>
      computeNextDeliveryAt(scenario.deliveryMode, step, { enrolledAt, previousDeliveredAt: enrolledAt, now: enrolledAt });
    const immediate: ScenarioStepRow[] = [];
    for (const step of steps) {
      if (schedule(step).getTime() > enrolledAt.getTime()) break;
      immediate.push(step);
    }
    let picked: ScenarioStepRow | null = null;
    for (const candidate of immediate) {
      if (await evaluateCondition(friendId, candidate)) {
        picked = candidate;
        break;
      }
    }
    if (!picked) return false;
    const firstStep = picked;

    const advancePast = async (enrollmentId: string) => {
      const next = steps[steps.indexOf(firstStep) + 1];
      if (next) await advanceFriendScenario(enrollmentId, firstStep.stepOrder, shiftedToJstString(schedule(next)));
      else await completeFriendScenario(enrollmentId);
    };
    const attachReachTag = async () => {
      if (!firstStep.onReachTagId) return;
      try {
        await addTagToFriend(friendId, firstStep.onReachTagId);
      } catch (error) {
        console.error(`[immediate-first-step] tag attach failed step=${firstStep.id}`, error);
      }
    };

    let advanceTargetId: string | null = null;

    if (mode === 'once') {
      const enrollment = options.enrollment ?? (await findOpenEnrollment(friendId, scenarioId));
      if (!enrollment || enrollment.currentStepOrder >= firstStep.stepOrder) return false;
      if (!(await claimFriendScenario(enrollment.id, enrollment.currentStepOrder))) return false;
      claimedId = enrollment.id;
      advanceTargetId = enrollment.id;
      if (!options.skipCooldown && (await sentRecently(friendId, firstStep.id, nowDate))) {
        await advancePast(enrollment.id);
        claimedId = null;
        await attachReachTag();
        return false;
      }
    } else {
      if (await sentRecently(friendId, firstStep.id, nowDate)) return false;
      const created = await enrollFriendInScenario(friendId, scenarioId, { now: nowDate });
      const row = created ?? (await findOpenEnrollment(friendId, scenarioId));
      if (row && row.currentStepOrder < firstStep.stepOrder) {
        if (!(await claimFriendScenario(row.id, row.currentStepOrder))) return false;
        claimedId = row.id;
        advanceTargetId = row.id;
      } else if (await sentRecently(friendId, firstStep.id, nowDate)) {
        return false;
      }
    }

    const release = async () => {
      if (!claimedId) return;
      await releaseFriendScenarioClaim(claimedId);
      claimedId = null;
    };

    const friend = await getFriendById(friendId);
    if (!friend) {
      await release();
      return false;
    }
    const ctxAccount = ctx.accountChannelId ? await getLineAccountByChannelId(ctx.accountChannelId) : null;
    const friendAccount = friend.lineAccountId ? await getAccount(friend.lineAccountId) : null;
    const sendAccount = (ctx.accountChannelId ? ctxAccount : (friendAccount ?? ctxAccount)) ?? (await resolveDefaultLineAccount());

    const logAccountId = friend.lineAccountId ?? sendAccount?.id ?? null;
    const prepared = await prepareStepMessage({
      friend,
      step: firstStep,
      liffId: async () => sendAccount?.liffId ?? null,
      linkAccountId: logAccountId,
      workerUrl: ctx.workerUrl,
    });

    try {
      if (options.reply) {
        await sendAndLog(
          options.reply.client,
          { type: 'reply', replyToken: options.reply.replyToken, to: { friendId }, messages: [prepared.message] },
          { source: 'scenario', scenarioStepId: firstStep.id, templateIdAtSend: prepared.templateIdAtSend, lineAccountId: logAccountId },
        );
      } else {
        const target = options.targetLineUserId ?? friend.lineUserId;
        if (!target) {
          await release();
          return false;
        }
        const claimedRow = advanceTargetId ? await getFriendScenarioById(advanceTargetId) : null;
        const retryKey = claimedRow
          ? await scenarioStepRetryKey({ friendScenarioId: claimedRow.id, stepId: firstStep.id, scheduledAt: claimedRow.nextDeliveryAt })
          : undefined;
        const client = new LineClient(sendAccount?.channelAccessToken || env.LINE_CHANNEL_ACCESS_TOKEN);
        await sendAndLog(
          client,
          { type: 'push', to: { friendId, lineUserId: target }, messages: [prepared.message], retryKey },
          { source: 'scenario', scenarioStepId: firstStep.id, templateIdAtSend: prepared.templateIdAtSend, lineAccountId: logAccountId },
        );
      }
    } catch (error) {
      console.error('[immediate-first-step] send failed, releasing claim:', error);
      await release();
      return false;
    }

    sent = true;
    settleAfterSend = async () => {
      if (!advanceTargetId) return;
      await advancePast(advanceTargetId);
      claimedId = null;
      await attachReachTag();
    };
    await settleAfterSend();
    settleAfterSend = null;
    return true;
  } catch (error) {
    console.error('[immediate-first-step] push failed:', error);
    try {
      if (sent && settleAfterSend) await settleAfterSend();
      else if (claimedId) await releaseFriendScenarioClaim(claimedId);
    } catch (settleError) {
      console.error('[immediate-first-step] post-failure settle failed:', settleError);
    }
    return sent;
  }
}

export async function enrollAndPushFirstStep(
  friendId: string,
  scenarioId: string,
  ctx: ImmediatePushContext,
  options: Omit<ImmediatePushOptions, 'mode' | 'enrollment'> = {},
): Promise<{ enrolled: boolean; sent: boolean }> {
  const enrollment = await enrollFriendInScenario(friendId, scenarioId, { now: options.now });
  if (!enrollment) return { enrolled: false, sent: false };
  const sent = await pushImmediateFirstStep(friendId, scenarioId, ctx, { ...options, enrollment });
  return { enrolled: true, sent };
}
