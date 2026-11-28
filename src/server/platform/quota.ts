// 自前の送信量の上限。
// env QUOTA_FRIENDS_MAX・QUOTA_MONTHLY_MESSAGES_MAX・QUOTA_NOTICE_URL。未設定か不正なら上限なし。
// 止めるのは一斉配信だけ（予約、queue、シナリオ、プロキシの multicast・broadcast・narrowcast）。1:1 の push と reply は止めない。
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

// 上限の設定、月初、使用量、見込みの判定は src/server/quota が正本。ここは env の値を
// 受ける形の薄い入口と、プロキシ・アカウント画面・定期実行が使う集計だけを持つ。
export { monthStartJst, wouldExceedMonthlyQuota, type QuotaConfig, type QuotaUsage };

const JST_OFFSET_MS = 9 * 3600_000;

export interface QuotaEnvValues {
  QUOTA_FRIENDS_MAX?: string;
  QUOTA_MONTHLY_MESSAGES_MAX?: string;
  QUOTA_NOTICE_URL?: string;
}

/** 上限の設定。0 は上限なし。引数を省くと env を読む */
export function quotaConfig(values: QuotaEnvValues = env): QuotaConfig {
  return coreQuotaConfig(values);
}

export function quotaEnabled(values: QuotaEnvValues = env): boolean {
  return coreQuotaEnabled(coreQuotaConfig(values));
}

/** `daysAgo` 日前（0 は今日）の JST の日付を yyyyMMdd で返す。LINE の insight の date に使う */
export function jstYyyyMmDd(daysAgo: number, now: Date = new Date()): string {
  const jst = new Date(now.getTime() + JST_OFFSET_MS - daysAgo * 86_400_000);
  return jst.toISOString().slice(0, 10).replace(/-/g, '');
}

/** 月の送信数に数える行。reply と test は数えない（LINE の「配信済みメッセージ数」に寄せる） */
const countedDelivery = or(isNull(messagesLog.deliveryType), eq(messagesLog.deliveryType, 'push'));

/**
 * LINE の broadcast API で送った全員配信は messages_log を宛先ごとに書かないので、
 * 送信時に記録した success_count を足す（line_request_id があるものだけ）。
 */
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

/**
 * アカウントごとの今月の送信数（`GET /api/line-accounts` の stats.messagesThisMonth と
 * delivery-health が同じ値を出すための1つの定義）。
 * messages_log は friends.line_account_id でアカウントに結ぶ（古い行は messages_log.line_account_id を持たない）。
 * line_account_id が NULL の全員配信はどのアカウントにも数えない。
 */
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

/**
 * 上限に対する今の使用量（`GET /api/usage` の data）。上限の無い項目は数えずに used=0。
 * 境界は非対称: 友だち数は「超えたら」、月間の送信数は「達したら」超過。
 */
export function getQuotaUsage(now: Date = new Date(), values: QuotaEnvValues = env): Promise<QuotaUsage> {
  return coreGetQuotaUsage(now, coreQuotaConfig(values));
}

export async function isQuotaExceeded(now: Date = new Date(), values: QuotaEnvValues = env): Promise<boolean> {
  if (!quotaEnabled(values)) return false;
  return (await getQuotaUsage(now, values)).exceeded;
}

/**
 * 全員配信の見込みの人数。アカウントを指定すると、line_account_id が NULL の古い行も含める
 * （それらにも届くので、上限の用途では多めに数えるのが安全側）。
 */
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

/**
 * 1 回の定期実行の一斉配信ジョブを始める。月間の上限があるときは順に1本ずつ走らせる
 * （並べると、どのジョブも同じ tick の他のジョブの送信を数えずに上限を越えうる）。
 * 失敗したジョブは記録して次へ進む。上限が無ければ全部をすぐ始める。
 */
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
