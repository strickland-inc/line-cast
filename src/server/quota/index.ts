import { db, sql } from 'void/db';
import { env } from 'void/env';

export interface QuotaConfig {
  friendsMax: number;
  monthlyMessagesMax: number;
  noticeUrl: string | null;
}

function positiveInt(value: string | undefined): number {
  const n = Number((value ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export function quotaConfig(source: { QUOTA_FRIENDS_MAX?: string; QUOTA_MONTHLY_MESSAGES_MAX?: string; QUOTA_NOTICE_URL?: string } = env): QuotaConfig {
  const url = (source.QUOTA_NOTICE_URL ?? '').trim();
  return {
    friendsMax: positiveInt(source.QUOTA_FRIENDS_MAX),
    monthlyMessagesMax: positiveInt(source.QUOTA_MONTHLY_MESSAGES_MAX),
    noticeUrl: url === '' ? null : url,
  };
}

export function quotaEnabled(config: QuotaConfig = quotaConfig()): boolean {
  return config.friendsMax > 0 || config.monthlyMessagesMax > 0;
}

export function monthStartJst(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 7) + '-01T00:00:00.000';
}

export interface QuotaUsage {
  friends: { used: number; max: number };
  monthlyMessages: { used: number; max: number };
  exceeded: boolean;
  noticeUrl: string | null;
}

export async function getQuotaUsage(now: Date = new Date(), config: QuotaConfig = quotaConfig()): Promise<QuotaUsage> {
  let friendsUsed = 0;
  let monthlyUsed = 0;
  if (config.friendsMax > 0) {
    const row = await db.get<{ count: number }>(sql`SELECT COUNT(*) AS count FROM friends WHERE is_following = 1`);
    friendsUsed = row?.count ?? 0;
  }
  if (config.monthlyMessagesMax > 0) {
    const start = monthStartJst(now);
    const logs = await db.get<{ count: number }>(sql`
      SELECT COUNT(*) AS count FROM messages_log
       WHERE direction = 'outgoing' AND (delivery_type IS NULL OR delivery_type = 'push') AND created_at >= ${start}`);
    const all = await db.get<{ count: number }>(sql`
      SELECT COALESCE(SUM(success_count), 0) AS count FROM broadcasts
       WHERE target_type = 'all' AND line_request_id IS NOT NULL AND sent_at >= ${start}`);
    monthlyUsed = (logs?.count ?? 0) + (all?.count ?? 0);
  }
  const exceeded =
    (config.friendsMax > 0 && friendsUsed > config.friendsMax) ||
    (config.monthlyMessagesMax > 0 && monthlyUsed >= config.monthlyMessagesMax);
  return {
    friends: { used: friendsUsed, max: config.friendsMax },
    monthlyMessages: { used: monthlyUsed, max: config.monthlyMessagesMax },
    exceeded,
    noticeUrl: config.noticeUrl,
  };
}

export function wouldExceedMonthlyQuota(usage: QuotaUsage, estimate: number | null): boolean {
  return (
    usage.monthlyMessages.max > 0 &&
    estimate !== null &&
    estimate > 0 &&
    usage.monthlyMessages.used + estimate > usage.monthlyMessages.max
  );
}
