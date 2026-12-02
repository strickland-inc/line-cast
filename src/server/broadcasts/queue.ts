import { broadcasts, messagesLog } from '@schema';
import { and, count, db, eq, ne, or, isNull, sql } from 'void/db';
import type { JobContext } from '../jobs/context';
import type { LineClient } from '../line/client';
import { LineMonthlyLimitError } from '../line/errors';
import { sendAndLog } from '../line/send';
import type { Message } from '../line/types';
import { buildMessage } from '../messages/build';
import {
  assertNoUnresolvedBroadcastVariables,
  hasRecipientVariables,
  renderBroadcastMessageContent,
} from '../messages/render';
import { createBroadcastRetryKey } from '../messages/retry-key';
import { calculateStaggerDelay, varyBatchMessages } from '../messages/stealth';
import { autoTrackContent } from '../messages/tracking';
import { allTargetGuardAudience, LinePlanQuotaError } from '../platform/quota-alert';
import { isQuotaExceeded } from '../platform/quota';
import { MULTICAST_BATCH_SIZE, PERSONALIZED_PUSH_BATCH_SIZE, processMultiAccountDedupBroadcast } from './dedup';
import {
  BROADCAST_MONTHLY_LIMIT_ERROR,
  BROADCAST_RECORDING_ERROR,
  BroadcastSenderError,
  broadcastDeliveryFailure,
  QUEUE_CONTINUE_ERROR,
  resolveSenderForBroadcast,
} from './errors';
import {
  claimQueuedBroadcast,
  createBroadcastInsight,
  listQueuedBroadcasts,
  saveBatchProgress,
  setBroadcastLastError,
  setBroadcastLineRequest,
  updateBroadcastStatus,
  type BroadcastRow,
} from './repo';
import { queuedAudienceParts, selectAudience, type AudienceRow } from './segment';
import { assertLinePlanQuota, countAllTargetFollowers, recordUpstreamQuota429, tagRecipients, unsupportedVariablesMessage } from './send';

export interface QueueResult {
  processed: number;
  failed: number;
}

export async function processQueuedBroadcasts(ctx: JobContext): Promise<QueueResult> {
  const result: QueueResult = { processed: 0, failed: 0 };
  for (const broadcast of await listQueuedBroadcasts()) {
    try {
      const sender = await resolveSenderForBroadcast(broadcast);
      await processQueuedBroadcastBatches(ctx, sender.client, broadcast, sender.account?.liffId ?? null);
      result.processed += 1;
    } catch (error) {
      result.failed += 1;
      ctx.logger.error(`[broadcast-queue] failed to process ${broadcast.id}:`, error);
      if (!(error instanceof BroadcastSenderError)) {
        try {
          await setBroadcastLastError(broadcast.id, QUEUE_CONTINUE_ERROR);
        } catch {
        }
      }
    }
  }
  return result;
}

async function loggedSendCount(broadcastId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(messagesLog)
    .where(
      and(
        eq(messagesLog.broadcastId, broadcastId),
        eq(messagesLog.direction, 'outgoing'),
        or(isNull(messagesLog.deliveryType), ne(messagesLog.deliveryType, 'test')),
      ),
    );
  return row?.n ?? 0;
}

async function alreadyLogged(broadcastId: string, friendId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: messagesLog.id })
    .from(messagesLog)
    .where(
      and(
        eq(messagesLog.broadcastId, broadcastId),
        eq(messagesLog.friendId, friendId),
        eq(messagesLog.direction, 'outgoing'),
        or(isNull(messagesLog.deliveryType), ne(messagesLog.deliveryType, 'test')),
      ),
    )
    .limit(1);
  return !!row;
}

async function unlockAt(broadcastId: string, offset: number, successCount?: number): Promise<void> {
  await db
    .update(broadcasts)
    .set({ batchOffset: offset, batchLockAt: null, ...(successCount !== undefined ? { successCount } : {}) })
    .where(eq(broadcasts.id, broadcastId));
}

async function stopOnMonthlyLimit(client: LineClient, broadcast: BroadcastRow, sent: number, total: number): Promise<void> {
  if (sent === 0) {
    await db.update(broadcasts).set({ status: 'draft', batchOffset: 0, batchLockAt: null }).where(eq(broadcasts.id, broadcast.id));
    await recordUpstreamQuota429(client, broadcast, { kind: 'reverted' });
    return;
  }
  await updateBroadcastStatus(broadcast.id, 'sent', { successCount: sent, totalCount: total, lastError: BROADCAST_MONTHLY_LIMIT_ERROR });
  await recordUpstreamQuota429(client, broadcast, { kind: 'partial', successCount: sent, totalCount: total });
}

async function revertOnPlanShortfall(client: LineClient, broadcast: BroadcastRow, audience: number | (() => Promise<number>)): Promise<boolean> {
  try {
    await assertLinePlanQuota(client, broadcast, audience);
    return false;
  } catch (error) {
    if (!(error instanceof LinePlanQuotaError)) throw error;
    await db.update(broadcasts).set({ status: 'draft', batchOffset: 0, batchLockAt: null }).where(eq(broadcasts.id, broadcast.id));
    return true;
  }
}

async function processQueuedBroadcastBatches(ctx: JobContext, client: LineClient, broadcast: BroadcastRow, liffId: string | null): Promise<void> {
  const batchOffset = broadcast.batchOffset || 0;
  const isDedupContinuation = broadcast.targetType === 'multi-account-dedup' && !!broadcast.dedupProgress;

  if (batchOffset === 0 && !isDedupContinuation && (await isQuotaExceeded(ctx.now))) return;
  if (!(await claimQueuedBroadcast(broadcast.id, batchOffset, ctx.now))) return;

  let finalType: string = broadcast.messageType;
  let finalContent = broadcast.messageContent;
  if (ctx.workerUrl && batchOffset === 0 && !isDedupContinuation && broadcast.trackLinks !== 0) {
    const tracked = await autoTrackContent(finalType, finalContent, ctx.workerUrl, { lineAccountId: broadcast.lineAccountId });
    finalType = tracked.messageType;
    finalContent = tracked.content;
    if (finalType !== broadcast.messageType || finalContent !== broadcast.messageContent) {
      await db
        .update(broadcasts)
        .set({ messageType: finalType as BroadcastRow['messageType'], messageContent: finalContent })
        .where(eq(broadcasts.id, broadcast.id));
    }
  }

  if (broadcast.targetType === 'multi-account-dedup') {
    const run = await processMultiAccountDedupBroadcast(ctx, {
      ...broadcast,
      messageType: finalType as BroadcastRow['messageType'],
      messageContent: finalContent,
    });
    if (!run.complete) {
      await saveBatchProgress(broadcast.id, 0, 0);
      return;
    }
    await createBroadcastInsight(broadcast.id);
    await updateBroadcastStatus(broadcast.id, 'sent', { totalCount: run.totalCount, successCount: run.successCount, now: ctx.now });
    if (run.quotaSkippedSummary) await setBroadcastLastError(broadcast.id, run.quotaSkippedSummary);
    return;
  }

  if (broadcast.lineAccountId) finalContent = renderBroadcastMessageContent(finalType, finalContent, { liffId });
  const altText = broadcast.altText || undefined;
  const message = buildMessage(finalType, finalContent, altText);

  let recipients: AudienceRow[];
  if (broadcast.segmentConditions) {
    recipients = await selectAudience(queuedAudienceParts(broadcast));
  } else if (broadcast.targetTagId) {
    recipients = (await tagRecipients(broadcast)).map((f) => ({ id: f.id, line_user_id: f.lineUserId, display_name: f.displayName }));
  } else {
    const followers = await countAllTargetFollowers(broadcast.lineAccountId);
    if (await revertOnPlanShortfall(client, broadcast, allTargetGuardAudience(broadcast.lineAccountId))) return;
    const retryKey = await createBroadcastRetryKey(broadcast.id, 'queued-broadcast', finalType, finalContent);
    const result = await sendAndLog(
      client,
      { type: 'broadcast', messages: [message], logFriendIds: [], retryKey },
      { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: broadcast.lineAccountId },
    );
    await setBroadcastLineRequest(broadcast.id, result.requestId ?? result.acceptedRequestId, null);
    await createBroadcastInsight(broadcast.id);
    await updateBroadcastStatus(broadcast.id, 'sent', { totalCount: followers, successCount: followers, now: ctx.now });
    return;
  }

  if (batchOffset === 0) {
    await db.update(broadcasts).set({ totalCount: recipients.length }).where(eq(broadcasts.id, broadcast.id));
    if (await revertOnPlanShortfall(client, broadcast, recipients.length)) return;
  }

  const unsupported = unsupportedVariablesMessage(finalContent);
  const personalized = hasRecipientVariables(finalContent);
  if (unsupported) {
    await saveBatchProgress(broadcast.id, batchOffset, 0);
    throw new Error(unsupported);
  }
  if (!personalized) {
    try {
      assertNoUnresolvedBroadcastVariables(finalContent);
    } catch (error) {
      await saveBatchProgress(broadcast.id, batchOffset, 0);
      throw error;
    }
  }

  let recordingError = broadcast.lastError?.includes(BROADCAST_RECORDING_ERROR) ? BROADCAST_RECORDING_ERROR : null;
  const unit = `bcast_${broadcast.id.slice(0, 8).replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const batchSize = personalized ? PERSONALIZED_PUSH_BATCH_SIZE : MULTICAST_BATCH_SIZE;
  const totalBatches = Math.ceil(recipients.length / batchSize);
  let currentOffset = batchOffset;

  while (currentOffset < recipients.length) {
    if (await isQuotaExceeded(ctx.now)) {
      await saveBatchProgress(broadcast.id, currentOffset, 0);
      return;
    }
    const batch = recipients.slice(currentOffset, currentOffset + batchSize);
    const batchIndex = Math.floor(currentOffset / batchSize);

    if (personalized) {
      for (const friend of batch) {
        if (await alreadyLogged(broadcast.id, friend.id)) {
          currentOffset++;
          continue;
        }
        try {
          const content = renderBroadcastMessageContent(finalType, finalContent, { displayName: friend.display_name });
          assertNoUnresolvedBroadcastVariables(content);
          const retryKey = await createBroadcastRetryKey(broadcast.id, 'personalized-push', friend.id, finalType, content);
          const result = await sendAndLog(
            client,
            {
              type: 'push',
              to: { friendId: friend.id, lineUserId: friend.line_user_id },
              messages: [buildMessage(finalType, content, altText)],
              retryKey,
              customAggregationUnits: [unit],
            },
            { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: broadcast.lineAccountId },
          );
          if (result.logError) {
            recordingError = BROADCAST_RECORDING_ERROR;
            await setBroadcastLastError(broadcast.id, recordingError);
            await unlockAt(broadcast.id, currentOffset, await loggedSendCount(broadcast.id));
            return;
          }
          currentOffset++;
        } catch (error) {
          if (error instanceof LineMonthlyLimitError) {
            await stopOnMonthlyLimit(client, broadcast, await loggedSendCount(broadcast.id), recipients.length);
            return;
          }
          const reason = broadcastDeliveryFailure(error);
          ctx.logger.error(`[broadcast-queue] personalized recipient ${friend.id} failed:`, reason);
          await setBroadcastLastError(broadcast.id, [recordingError, reason].filter(Boolean).join('\n'));
          await unlockAt(broadcast.id, currentOffset, await loggedSendCount(broadcast.id));
          return;
        }
      }
      await unlockAt(broadcast.id, currentOffset, await loggedSendCount(broadcast.id));
      if (currentOffset < recipients.length) return;
      break;
    }

    if (batchIndex > 0) await ctx.sleep(calculateStaggerDelay(recipients.length, batchIndex));
    const [batchMessage] = varyBatchMessages([message], batchIndex, totalBatches) as [Message];
    try {
      const retryKey = await createBroadcastRetryKey(broadcast.id, 'queued-multicast', ...batch.map((f) => f.id), JSON.stringify(batchMessage));
      const result = await sendAndLog(
        client,
        {
          type: 'multicast',
          to: batch.map((f) => ({ friendId: f.id, lineUserId: f.line_user_id })),
          messages: [batchMessage],
          retryKey,
          customAggregationUnits: [unit],
        },
        { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: broadcast.lineAccountId, logMessages: [message] },
      );
      if (result.logError) {
        recordingError = BROADCAST_RECORDING_ERROR;
        await setBroadcastLastError(broadcast.id, recordingError);
      }
    } catch (error) {
      if (error instanceof LineMonthlyLimitError) {
        const [row] = await db.select({ successCount: broadcasts.successCount }).from(broadcasts).where(eq(broadcasts.id, broadcast.id));
        await stopOnMonthlyLimit(client, broadcast, row?.successCount ?? 0, recipients.length);
        return;
      }
      ctx.logger.error(`[broadcast-queue] batch ${batchIndex} failed:`, broadcastDeliveryFailure(error));
      await setBroadcastLastError(broadcast.id, [recordingError, broadcastDeliveryFailure(error)].filter(Boolean).join('\n'));
      await saveBatchProgress(broadcast.id, currentOffset, 0);
      return;
    }
    currentOffset += batch.length;
    await db
      .update(broadcasts)
      .set({ successCount: sql`${broadcasts.successCount} + ${batch.length}` })
      .where(eq(broadcasts.id, broadcast.id));
  }

  await setBroadcastLineRequest(broadcast.id, null, unit);
  await createBroadcastInsight(broadcast.id);
  await updateBroadcastStatus(broadcast.id, 'sent', { lastError: recordingError, now: ctx.now });
}
