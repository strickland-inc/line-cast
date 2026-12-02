import { broadcasts, friends, messagesLog } from '@schema';
import { and, count, db, eq, gte, isNotNull, isNull, or, sql } from 'void/db';
import { env } from 'void/env';
import {
  getQuotaUsage as coreGetQuotaUsage,
  monthStartJst,
  quotaConfig as coreQuotaConfig,
  quotaEnabled as coreQuotaEnabled,
  wouldExceedMonthlyQuota,
  type QuotaConfig,
  type QuotaUsage,
} from '../quota';

export { monthStartJst, wouldExceedMonthlyQuota, type QuotaConfig, type QuotaUsage };

const JST_OFFSET_MS = 9 * 3600_000;

export interface QuotaEnvValues {
  QUOTA_FRIENDS_MAX?: string;
  QUOTA_MONTHLY_MESSAGES_MAX?: string;
  QUOTA_NOTICE_URL?: string;
}

export function quotaConfig(values: QuotaEnvValues = env): QuotaConfig {
  return coreQuotaConfig(values);
}

export function quotaEnabled(values: QuotaEnvValues = env): boolean {
  return coreQuotaEnabled(coreQuotaConfig(values));
}

export function jstYyyyMmDd(daysAgo: number, now: Date = new Date()): string {
  const jst = new Date(now.getTime() + JST_OFFSET_MS - daysAgo * 86_400_000);
  return jst.toISOString().slice(0, 10).replace(/-/g, '');
}

const countedDelivery = or(isNull(messagesLog.deliveryType), eq(messagesLog.deliveryType, 'push'));

async function broadcastApiSuccessSince(cutoff: string, lineAccountId?: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${broadcasts.successCount}), 0)` })
    .from(broadcasts)
    .where(
      and(
        eq(broadcasts.targetType, 'all'),
        isNotNull(broadcasts.lineRequestId),
        gte(broadcasts.sentAt, cutoff),
        lineAccountId ? eq(broadcasts.lineAccountId, lineAccountId) : undefined,
      ),
    );
  return Number(row?.total ?? 0);
}

export async function countAccountMonthlyMessages(lineAccountId: string, now: Date = new Date()): Promise<number> {
  const cutoff = monthStartJst(now);
  const [logRow] = await db
    .select({ n: count() })
    .from(messagesLog)
    .innerJoin(friends, eq(friends.id, messagesLog.friendId))
    .where(
      and(
        eq(messagesLog.direction, 'outgoing'),
        countedDelivery,
        gte(messagesLog.createdAt, cutoff),
        eq(friends.lineAccountId, lineAccountId),
      ),
    );
  return (logRow?.n ?? 0) + (await broadcastApiSuccessSince(cutoff, lineAccountId));
}

export function getQuotaUsage(now: Date = new Date(), values: QuotaEnvValues = env): Promise<QuotaUsage> {
  return coreGetQuotaUsage(now, coreQuotaConfig(values));
}

export async function isQuotaExceeded(now: Date = new Date(), values: QuotaEnvValues = env): Promise<boolean> {
  if (!quotaEnabled(values)) return false;
  return (await getQuotaUsage(now, values)).exceeded;
}

export async function countFollowersForAllTarget(lineAccountId: string | null): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(friends)
    .where(
      and(
        eq(friends.isFollowing, 1),
        lineAccountId ? or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId)) : undefined,
      ),
    );
  return row?.n ?? 0;
}

export function startBulkSendJobs(tasks: Array<() => Promise<unknown>>, values: QuotaEnvValues = env): Promise<unknown>[] {
  if (quotaConfig(values).monthlyMessagesMax === 0) return tasks.map((t) => t());
  return [
    (async () => {
      for (const task of tasks) {
        try {
          await task();
        } catch (error) {
          console.error('[quota] bulk send job failed:', error);
        }
      }
    })(),
  ];
}
