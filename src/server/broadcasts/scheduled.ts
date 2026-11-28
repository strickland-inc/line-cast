// 予約配信と、止まった queue の復旧。
import { broadcasts } from '@schema';
import { and, db, eq, isNotNull } from 'void/db';
import type { JobContext } from '../jobs/context';
import { getQuotaUsage, quotaEnabled, wouldExceedMonthlyQuota } from '../platform/quota';
import { activeDedupBreakdown } from './dedup';
import { BroadcastDeliveryError, resolveSenderForBroadcast } from './errors';
import { recoverStalledBroadcastRows, setBroadcastLastError, type BroadcastRow } from './repo';
import { countAudience, personalizedAudienceParts, queuedAudienceParts } from './segment';
import { hasRecipientVariables } from '../messages/render';
import { BroadcastConfigError, countAllTargetFollowers, processBroadcastSend } from './send';

/**
 * 送ったら何通になるかの見積り（自前の月間上限の判定に使う）。数えられない対象は null（止めない）。
 * - 重複除外: 有効なアカウントの当選者の数
 * - 保存した条件・segment: queue と同じ条件で数える
 * - 差し込み: 個人宛ての宛先
 * - tag: 追従中でタグの付いた人（アカウントは厳密）
 * - all: 追従数（アカウント指定なら NULL の古い行も含める）
 */
export async function estimateSendAudience(broadcast: BroadcastRow): Promise<number | null> {
  if (broadcast.targetType === 'multi-account-dedup') return (await activeDedupBreakdown(broadcast)).total;
  if (broadcast.segmentConditions) return (await countAudience(queuedAudienceParts(broadcast))).total;
  if (broadcast.targetType === 'segment') return null;
  if (broadcast.targetType === 'tag' || hasRecipientVariables(broadcast.messageContent)) {
    const parts = personalizedAudienceParts(broadcast);
    return parts ? (await countAudience(parts)).total : null;
  }
  return countAllTargetFollowers(broadcast.lineAccountId);
}

/** 止まった queue の行のロックを外す（毎 tick、step 1） */
export async function recoverStalledBroadcasts(ctx: JobContext): Promise<void> {
  const recovered = await recoverStalledBroadcastRows(ctx.now);
  if (recovered > 0) ctx.logger.warn(`[broadcast] recovered ${recovered} stalled queued broadcast(s)`);
}

function isDue(row: BroadcastRow, now: Date): boolean {
  if (!row.scheduledAt) return false;
  const at = new Date(row.scheduledAt).getTime();
  return Number.isFinite(at) && at <= now.getTime();
}

/**
 * 時刻の来た予約配信を送る。
 * 1. 自前の上限を超えていればやめる。見積りで超える行は飛ばす（scheduled のまま）
 * 2. 送信元を確かめ、`scheduled → sending` の条件付き UPDATE で取る。取れなければ飛ばす
 * 3. 送る。送ったあとの失敗（BroadcastDeliveryError）は状態をそのまま、設定の誤り（差し込みの名前が無い、
 *    segment に条件が無い）は draft に戻して last_error に残す（scheduled に戻すと毎 tick 失敗し続ける）。
 *    それ以外は scheduled に戻して次の tick で再試行
 */
export async function processScheduledBroadcasts(ctx: JobContext): Promise<void> {
  const rows = await db.select().from(broadcasts).where(and(eq(broadcasts.status, 'scheduled'), isNotNull(broadcasts.scheduledAt)));
  const due = rows.filter((row) => isDue(row, ctx.now)).sort((a, b) => new Date(a.scheduledAt!).getTime() - new Date(b.scheduledAt!).getTime());

  for (const broadcast of due) {
    if (quotaEnabled()) {
      const usage = await getQuotaUsage(ctx.now);
      if (usage.exceeded) return;
      if (usage.monthlyMessages.max > 0 && wouldExceedMonthlyQuota(usage, await estimateSendAudience(broadcast))) continue;
    }
    try {
      // 送信元が決まらない行は取らずに残す（理由は last_error に書く。アカウントを直せば次の tick で送る）
      await resolveSenderForBroadcast(broadcast);
      const claim = await db
        .update(broadcasts)
        .set({ status: 'sending' })
        .where(and(eq(broadcasts.id, broadcast.id), eq(broadcasts.status, 'scheduled')))
        .run();
      if (((claim as { meta?: { changes?: number } }).meta?.changes ?? 0) === 0) continue;
      await processBroadcastSend(ctx.defaultLineClient, broadcast.id, { workerUrl: ctx.workerUrl, sleep: ctx.sleep });
    } catch (error) {
      ctx.logger.error(`[broadcast] scheduled broadcast ${broadcast.id} failed:`, error);
      if (error instanceof BroadcastDeliveryError) continue;
      try {
        if (error instanceof BroadcastConfigError) {
          await setBroadcastLastError(broadcast.id, error.message);
          await db.update(broadcasts).set({ status: 'draft' }).where(and(eq(broadcasts.id, broadcast.id), eq(broadcasts.status, 'sending')));
        } else {
          await db.update(broadcasts).set({ status: 'scheduled' }).where(and(eq(broadcasts.id, broadcast.id), eq(broadcasts.status, 'sending')));
        }
      } catch (resetError) {
        ctx.logger.error(`[broadcast] failed to reset ${broadcast.id}:`, resetError);
      }
    }
  }
}
