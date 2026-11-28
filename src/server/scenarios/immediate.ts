// 即時の step 1。
// cron を待たずに最初のステップを送り、cron が同じステップを送らないよう登録を進める。
// cron と同じ claim（active → delivering）を取ってから送るので、どちらか一方だけが送る。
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
  /** `{{auth_url:}}` と計測リンクの土台。無ければそれらを置換しない */
  workerUrl?: string;
  /**
   * 呼び出し側が確かめたチャネル（LIFF・OAuth の `account=`）。follow の webhook が
   * line_account_id を書く前でも、そのアカウントから送り、そのアカウントの計測リンクにする
   */
  accountChannelId?: string | null;
}

export interface ImmediatePushOptions {
  /**
   * - `once`（既定）: 登録が既にあり、まだ step 1 の前にあるときだけ1回送る
   * - `every-click`: 計測リンク・流入ルートのクリックのたびに送る。登録が無ければ作る。
   *   step 1 を送るべき登録は claim してから送り、claim が取れなければ送らない
   */
  mode?: 'once' | 'every-click';
  /** `once` で、作ったばかりの登録（探す手間を省く） */
  enrollment?: { id: string; currentStepOrder: number } | null;
  /** 送り先の LINE の userId（LIFF の id_token から分かっているとき） */
  targetLineUserId?: string;
  /** follow の reply token で送る（無料）。失敗したら claim を戻し、cron の push に任せる */
  reply?: { client: LineClient; replyToken: string };
  /** 60 秒以内の同じステップの送信を見ない。follow の friend_add は再フォローにも必ず返すので付ける */
  skipCooldown?: boolean;
  /** 今。既定は実際の時刻 */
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

/**
 * 最初のステップを今すぐ送る。実際に送ったら true。
 * - シナリオが無効なら送らない
 * - 先頭から「予定時刻が今以前」のステップを集め、条件に合う最初の1つだけを送る（2つ目以降は cron）
 * - 送信元: `accountChannelId` のアカウント > 友だちのアカウント > 有効なアカウントがちょうど1つならそれ > env のトークン
 * - 送る前に失敗したら claim を戻す。送ったあとに失敗しても登録は進める（cron に送り直させない）
 * - claim した送信には cron と同じ retry key を付ける（reply は key を持てない）
 */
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

    // 送ったあとに進める登録。null はクリックのたびの送り直し（登録は既に先へ進んでいる）
    let advanceTargetId: string | null = null;

    if (mode === 'once') {
      const enrollment = options.enrollment ?? (await findOpenEnrollment(friendId, scenarioId));
      if (!enrollment || enrollment.currentStepOrder >= firstStep.stepOrder) return false;
      if (!(await claimFriendScenario(enrollment.id, enrollment.currentStepOrder))) return false;
      claimedId = enrollment.id;
      advanceTargetId = enrollment.id;
      // claim では見えない別の送信がこのステップを送ったばかりなら、送らずに進める（タグは付ける）
      if (!options.skipCooldown && (await sentRecently(friendId, firstStep.id, nowDate))) {
        await advancePast(enrollment.id);
        claimedId = null;
        await attachReachTag();
        return false;
      }
    } else {
      // ページを開き直すたびに呼ばれるので、登録より先に 60 秒の重複を見る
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

    // 呼び出し側が直前に書いた ref_code・user_id・line_account_id を反映するため読み直す
    const friend = await getFriendById(friendId);
    if (!friend) {
      await release();
      return false;
    }
    const ctxAccount = ctx.accountChannelId ? await getLineAccountByChannelId(ctx.accountChannelId) : null;
    const friendAccount = friend.lineAccountId ? await getAccount(friend.lineAccountId) : null;
    const sendAccount = (ctx.accountChannelId ? ctxAccount : (friendAccount ?? ctxAccount)) ?? (await resolveDefaultLineAccount());

    // messages_log.line_account_id と計測リンクのアカウント。友だちのアカウント、無ければ送ったアカウント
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

/** 登録して、step 1 が今なら即時に送る（タグの付与と同じ流れを、ほかの入口から使うとき） */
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
