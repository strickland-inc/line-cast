import { broadcasts, friends, lineAccounts } from '@schema';
import { and, count, db, eq, isNull, or } from 'void/db';
import type { LineClient } from '../line/client';
import { LineMonthlyLimitError } from '../line/errors';
import { sendAndLog } from '../line/send';
import type { Message } from '../line/types';
import { buildMessage } from '../messages/build';
import {
  assertNoUnresolvedBroadcastVariables,
  getUnsupportedBroadcastVariables,
  hasRecipientVariables,
  renderBroadcastMessageContent,
} from '../messages/render';
import { createBroadcastRetryKey } from '../messages/retry-key';
import { calculateStaggerDelay, varyBatchMessages } from '../messages/stealth';
import { autoTrackContent } from '../messages/tracking';
import {
  allTargetGuardAudience,
  getLinePlanQuotaShortfall,
  LinePlanQuotaError,
  notifyQuotaAlert,
  readPlanQuotaSnapshot,
} from '../platform/quota-alert';
import { getFriendsByTag } from '../tags/tags';
import { activeDedupBreakdown, MULTICAST_BATCH_SIZE } from './dedup';
import {
  BROADCAST_MONTHLY_LIMIT_ERROR,
  BROADCAST_RECORDING_ERROR,
  BroadcastDeliveryError,
  broadcastDeliveryFailure,
  isDefiniteLineRejection,
  resolveSenderForBroadcast,
} from './errors';
import {
  createBroadcastInsight,
  getBroadcastById,
  setBroadcastLastError,
  setBroadcastLineRequest,
  updateBroadcastStatus,
  type BroadcastRow,
} from './repo';
import { countAudience, markerConditions, personalizedAudienceParts } from './segment';

export class BroadcastConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BroadcastConfigError';
  }
}

export interface SendOptions {
  workerUrl?: string;
  sleep: (ms: number) => Promise<void>;
}

export function unsupportedVariablesMessage(content: string): string | null {
  const unsupported = getUnsupportedBroadcastVariables(content);
  return unsupported.length > 0 ? `Unsupported broadcast variables: ${unsupported.map((v) => `{{${v}}}`).join(', ')}` : null;
}

export function missingNameMessage(count: number): string {
  return `Cannot personalize broadcast: ${count} recipient(s) have no display name`;
}

export const SEGMENT_REQUIRED_MESSAGE = 'segmentConditions is required when targetType is "segment"';

async function accountName(accountId: string | null): Promise<string | null> {
  if (!accountId) return null;
  try {
    const [row] = await db.select({ name: lineAccounts.name }).from(lineAccounts).where(eq(lineAccounts.id, accountId)).limit(1);
    return row?.name ?? null;
  } catch {
    return null;
  }
}

export async function assertLinePlanQuota(
  client: LineClient,
  broadcast: Pick<BroadcastRow, 'id' | 'title' | 'lineAccountId'>,
  audience: number | (() => Promise<number>),
): Promise<void> {
  const shortfall = await getLinePlanQuotaShortfall(client, audience);
  if (!shortfall) return;
  await setBroadcastLastError(
    broadcast.id,
    `LINEプラン月間クォータ不足のため送信を中止: 残り${shortfall.remaining}通 < 配信対象${shortfall.audience}人 ` +
      `(上限${shortfall.limit}通・消費${shortfall.consumption}通)`,
  );
  await notifyQuotaAlert({
    lineAccountId: broadcast.lineAccountId ?? 'default',
    accountName: await accountName(broadcast.lineAccountId),
    shortfall,
    source: 'pre-send',
    broadcastId: broadcast.id,
    broadcastTitle: broadcast.title,
  });
  throw new LinePlanQuotaError(shortfall);
}

export async function recordUpstreamQuota429(
  client: LineClient,
  broadcast: Pick<BroadcastRow, 'id' | 'title' | 'lineAccountId'>,
  outcome: { kind: 'reverted' } | { kind: 'partial'; successCount: number; totalCount: number },
): Promise<void> {
  try {
    let snapshot: Awaited<ReturnType<typeof readPlanQuotaSnapshot>> = null;
    try {
      snapshot = await readPlanQuotaSnapshot(client);
    } catch {
    }
    const note = snapshot ? ` (残り${snapshot.remaining}通 / 上限${snapshot.limit}通)` : '';
    await setBroadcastLastError(
      broadcast.id,
      outcome.kind === 'reverted'
        ? `LINEがクォータ超過 (429) で送信を拒否したため下書きに戻しました${note}`
        : `LINEがクォータ超過 (429) を返したため残りのバッチを中止しました (送信済み${outcome.successCount}/${outcome.totalCount}人)${note}`,
    );
    await notifyQuotaAlert({
      lineAccountId: broadcast.lineAccountId ?? 'default',
      accountName: await accountName(broadcast.lineAccountId),
      shortfall: snapshot ? { ...snapshot, audience: 0 } : { limit: 0, consumption: 0, remaining: 0, audience: 0 },
      source: 'upstream-429',
      broadcastId: broadcast.id,
      broadcastTitle: broadcast.title,
    });
  } catch (error) {
    console.error(`[broadcast] upstream 429 record failed (${broadcast.id})`, error);
  }
}

export async function countAllTargetFollowers(lineAccountId: string | null): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(friends)
    .where(and(eq(friends.isFollowing, 1), lineAccountId ? or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId)) : undefined));
  return row?.n ?? 0;
}

export async function tagRecipients(broadcast: Pick<BroadcastRow, 'targetTagId' | 'lineAccountId'>) {
  const rows = await getFriendsByTag(broadcast.targetTagId!, broadcast.lineAccountId);
  return rows.filter((f) => f.isFollowing === 1 && (broadcast.lineAccountId != null || f.lineAccountId == null));
}

async function moveToQueueIfNeeded(broadcast: BroadcastRow): Promise<boolean> {
  if (broadcast.targetType === 'multi-account-dedup') {
    const { total } = await activeDedupBreakdown(broadcast);
    await db.update(broadcasts).set({ status: 'sending', batchOffset: 0, totalCount: total }).where(eq(broadcasts.id, broadcast.id));
    return true;
  }
  if (broadcast.targetType === 'segment' && !broadcast.segmentConditions) throw new BroadcastConfigError(SEGMENT_REQUIRED_MESSAGE);
  const personalized = hasRecipientVariables(broadcast.messageContent);
  if (!personalized && !broadcast.segmentConditions) return false;
  if (personalized && !broadcast.segmentConditions) {
    const parts = personalizedAudienceParts(broadcast);
    if (!parts) throw new BroadcastConfigError('targetTagId is required for tag delivery');
    const audience = await countAudience(parts);
    if (audience.missingName > 0) throw new BroadcastConfigError(missingNameMessage(audience.missingName));
    await db
      .update(broadcasts)
      .set({ status: 'sending', batchOffset: 0, totalCount: audience.total, segmentConditions: JSON.stringify(markerConditions(broadcast)) })
      .where(eq(broadcasts.id, broadcast.id));
    return true;
  }
  await db.update(broadcasts).set({ status: 'sending', batchOffset: 0 }).where(eq(broadcasts.id, broadcast.id));
  return true;
}

export async function processBroadcastSend(client: LineClient, broadcastId: string, options: SendOptions): Promise<BroadcastRow> {
  const broadcast = await getBroadcastById(broadcastId);
  if (!broadcast) throw new Error(`Broadcast ${broadcastId} not found`);
  const sender = await resolveSenderForBroadcast(broadcast);
  client = broadcast.targetType === 'multi-account-dedup' ? client : sender.client;
  await updateBroadcastStatus(broadcastId, 'sending');

  const unsupported = unsupportedVariablesMessage(broadcast.messageContent);
  if (unsupported) throw new BroadcastConfigError(unsupported);
  if (await moveToQueueIfNeeded(broadcast)) return (await getBroadcastById(broadcastId))!;

  let finalType: string = broadcast.messageType;
  let finalContent = broadcast.messageContent;
  if (options.workerUrl && broadcast.trackLinks !== 0) {
    const tracked = await autoTrackContent(finalType, finalContent, options.workerUrl, { lineAccountId: broadcast.lineAccountId });
    finalType = tracked.messageType;
    finalContent = tracked.content;
  }
  if (broadcast.lineAccountId) {
    finalContent = renderBroadcastMessageContent(finalType, finalContent, { liffId: sender.account?.liffId ?? null });
  }
  assertNoUnresolvedBroadcastVariables(finalContent);
  const message = buildMessage(finalType, finalContent, broadcast.altText || undefined);

  let totalCount = 0;
  let successCount = 0;
  let attempted = false;
  let accepted = false;
  let lastError: string | null = null;
  let hitMonthlyLimit = false;

  try {
    if (broadcast.targetType === 'all') {
      const followers = await countAllTargetFollowers(broadcast.lineAccountId);
      await assertLinePlanQuota(client, broadcast, allTargetGuardAudience(broadcast.lineAccountId));
      const retryKey = await createBroadcastRetryKey(broadcast.id, 'broadcast', finalType, finalContent);
      totalCount = followers;
      attempted = true;
      const result = await sendAndLog(
        client,
        { type: 'broadcast', messages: [message], logFriendIds: [], retryKey },
        { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: broadcast.lineAccountId },
      );
      accepted = true;
      successCount = totalCount;
      await setBroadcastLineRequest(broadcast.id, result.requestId ?? result.acceptedRequestId, null);
    } else if (broadcast.targetType === 'tag') {
      if (!broadcast.targetTagId) throw new BroadcastConfigError('target_tag_id is required for tag-targeted broadcasts');
      const recipients = await tagRecipients(broadcast);
      totalCount = recipients.length;
      await assertLinePlanQuota(client, broadcast, totalCount);
      const totalBatches = Math.ceil(recipients.length / MULTICAST_BATCH_SIZE);
      const unit = `bcast_${broadcast.id.slice(0, 8)}`;
      for (let i = 0; i < recipients.length; i += MULTICAST_BATCH_SIZE) {
        const batchIndex = i / MULTICAST_BATCH_SIZE;
        const batch = recipients.slice(i, i + MULTICAST_BATCH_SIZE);
        if (batchIndex > 0) await options.sleep(calculateStaggerDelay(recipients.length, batchIndex));
        const [batchMessage] = varyBatchMessages([message], batchIndex, totalBatches) as [Message];
        try {
          const retryKey = await createBroadcastRetryKey(broadcast.id, 'multicast', ...batch.map((f) => f.id), JSON.stringify(batchMessage));
          attempted = true;
          const result = await sendAndLog(
            client,
            {
              type: 'multicast',
              to: batch.map((f) => ({ friendId: f.id, lineUserId: f.lineUserId })),
              messages: [batchMessage],
              retryKey,
              customAggregationUnits: [unit],
            },
            { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: broadcast.lineAccountId, logMessages: [message] },
          );
          accepted = true;
          successCount += batch.length;
          if (result.logError) {
            lastError = BROADCAST_RECORDING_ERROR;
            break;
          }
        } catch (error) {
          if (error instanceof LineMonthlyLimitError) {
            hitMonthlyLimit = true;
            lastError = BROADCAST_MONTHLY_LIMIT_ERROR;
            break;
          }
          console.error(`[broadcast] multicast batch ${batchIndex} failed:`, broadcastDeliveryFailure(error));
          lastError = broadcastDeliveryFailure(error);
          break;
        }
      }
      if (hitMonthlyLimit && successCount === 0) {
        await updateBroadcastStatus(broadcastId, 'draft');
        await recordUpstreamQuota429(client, broadcast, { kind: 'reverted' });
        throw new BroadcastDeliveryError(BROADCAST_MONTHLY_LIMIT_ERROR);
      }
      await setBroadcastLineRequest(broadcast.id, null, unit);
    }

    await createBroadcastInsight(broadcast.id);
    await updateBroadcastStatus(broadcastId, 'sent', { totalCount, successCount, lastError });
    if (hitMonthlyLimit) await recordUpstreamQuota429(client, broadcast, { kind: 'partial', successCount, totalCount });
  } catch (error) {
    if (error instanceof BroadcastDeliveryError) throw error;
    const monthly = error instanceof LineMonthlyLimitError;
    if (monthly) await recordUpstreamQuota429(client, broadcast, { kind: 'reverted' });
    if (attempted) {
      const needsReview = accepted || !isDefiniteLineRejection(error);
      const reason = accepted ? BROADCAST_RECORDING_ERROR : broadcastDeliveryFailure(error);
      try {
        await updateBroadcastStatus(broadcastId, needsReview ? 'sent' : 'draft', {
          totalCount,
          successCount,
          ...(monthly ? {} : { lastError: reason }),
        });
      } catch {
      }
      throw new BroadcastDeliveryError(reason);
    }
    await updateBroadcastStatus(broadcastId, 'draft');
    throw error;
  }

  if (lastError) throw new BroadcastDeliveryError(lastError);
  return (await getBroadcastById(broadcastId))!;
}
