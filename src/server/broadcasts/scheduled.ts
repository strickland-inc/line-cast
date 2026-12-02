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

export async function recoverStalledBroadcasts(ctx: JobContext): Promise<void> {
  const recovered = await recoverStalledBroadcastRows(ctx.now);
  if (recovered > 0) ctx.logger.warn(`[broadcast] recovered ${recovered} stalled queued broadcast(s)`);
}

function isDue(row: BroadcastRow, now: Date): boolean {
  if (!row.scheduledAt) return false;
  const at = new Date(row.scheduledAt).getTime();
  return Number.isFinite(at) && at <= now.getTime();
}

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
