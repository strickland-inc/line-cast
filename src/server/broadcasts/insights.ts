// 一斉配信の insight（開封とクリック）。LINE から取り直す route と、1日1回の cron。
import { broadcastInsights, broadcasts, friends, lineAccounts, messagesLog } from '@schema';
import { and, db, eq, inArray, sql } from 'void/db';
import { ApiError } from '../http';
import type { JobContext } from '../jobs/context';
import { getLineAccount } from '../line/accounts';
import { LineClient } from '../line/client';
import { env } from 'void/env';
import { jstNow } from '../time';
import { getBroadcastById, latestInsight, parseJsonArray, type BroadcastRow } from './repo';

interface InsightNumbers {
  delivered: number | null;
  uniqueImpression: number | null;
  uniqueClick: number | null;
  uniqueMediaPlayed: number | null;
}

function rates(n: InsightNumbers) {
  return {
    openRate: n.delivered && n.uniqueImpression ? n.uniqueImpression / n.delivered : null,
    clickRate: n.delivered && n.uniqueClick ? n.uniqueClick / n.delivered : null,
  };
}

/** 送信日（JST）を yyyyMMdd に */
export function sentDateOf(sentAt: string): string {
  return sentAt.slice(0, 10).replace(/-/g, '');
}

function overviewOf(response: unknown): Record<string, unknown> {
  return ((response as { overview?: Record<string, unknown> } | null)?.overview ?? {}) as Record<string, unknown>;
}

function firstMessageOf(response: unknown): { overview: Record<string, unknown>; hasData: boolean } {
  const messages = (response as { messages?: Array<Record<string, unknown>> } | null)?.messages;
  return { overview: messages?.[0] ?? {}, hasData: !!messages && messages.length > 0 };
}

function num(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

async function clientForAccountId(accountId: string | null, clients?: ReadonlyMap<string, LineClient>, fallback?: LineClient): Promise<LineClient> {
  if (accountId) {
    const cached = clients?.get(accountId);
    if (cached) return cached;
    const account = await getLineAccount(accountId);
    if (account) return new LineClient(account.channelAccessToken);
  }
  return fallback ?? new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN);
}

type InsightTarget = Pick<BroadcastRow, 'lineRequestId' | 'aggregationUnit' | 'lineAccountId' | 'targetType' | 'accountIds' | 'sentAt' | 'successCount'>;

export type InsightFetch =
  | { kind: 'ok'; numbers: InsightNumbers; rawResponse: string }
  | { kind: 'all-failed' }
  | { kind: 'no-tracking' };

/**
 * LINE から数を取る。
 * - line_request_id（全員配信）: message event insight
 * - 重複除外: アカウントごとに unit insight を取って足す（無効なアカウントも、トークンがあれば取る）。delivered は success_count で代用
 * - それ以外の unit（tag）: unit insight
 * 失敗は投げる（重複除外は全アカウントが失敗したときだけ all-failed）。
 */
export async function fetchInsightFromLine(
  target: InsightTarget,
  clients?: ReadonlyMap<string, LineClient>,
  fallback?: LineClient,
): Promise<InsightFetch> {
  const sentDate = sentDateOf(target.sentAt ?? '');
  if (target.lineRequestId) {
    const client = await clientForAccountId(target.lineAccountId, clients, fallback);
    const response = await client.getMessageEventInsight(target.lineRequestId);
    const o = overviewOf(response);
    return {
      kind: 'ok',
      numbers: { delivered: num(o.delivered), uniqueImpression: num(o.uniqueImpression), uniqueClick: num(o.uniqueClick), uniqueMediaPlayed: num(o.uniqueMediaPlayed) },
      rawResponse: JSON.stringify(response),
    };
  }
  if (target.aggregationUnit && target.targetType === 'multi-account-dedup') {
    const accountIds = parseJsonArray(target.accountIds) ?? [];
    const perAccount: Array<{ accountId: string; data: unknown }> = [];
    let impression = 0;
    let click = 0;
    let media = 0;
    let hasAnyData = false;
    let allFailed = true;
    for (const accountId of accountIds) {
      const account = await getLineAccount(accountId);
      if (!account) continue;
      try {
        const response = await new LineClient(account.channelAccessToken).getUnitInsight(target.aggregationUnit, sentDate, sentDate);
        perAccount.push({ accountId, data: response });
        allFailed = false;
        const { overview, hasData } = firstMessageOf(response);
        impression += num(overview.uniqueImpression) ?? 0;
        click += num(overview.uniqueClick) ?? 0;
        media += num(overview.uniqueMediaPlayed) ?? 0;
        if (hasData) hasAnyData = true;
      } catch (error) {
        console.error(`[insight] dedup account ${accountId} failed:`, error);
        perAccount.push({ accountId, data: { error: String(error) } });
      }
    }
    if (allFailed && accountIds.length > 0) return { kind: 'all-failed' };
    return {
      kind: 'ok',
      numbers: {
        delivered: target.successCount ?? null,
        uniqueImpression: hasAnyData ? impression : null,
        uniqueClick: hasAnyData ? click : null,
        uniqueMediaPlayed: hasAnyData ? media : null,
      },
      rawResponse: JSON.stringify({ perAccount }),
    };
  }
  if (target.aggregationUnit) {
    const client = await clientForAccountId(target.lineAccountId, clients, fallback);
    const response = await client.getUnitInsight(target.aggregationUnit, sentDate, sentDate);
    const { overview } = firstMessageOf(response);
    return {
      kind: 'ok',
      numbers: { delivered: null, uniqueImpression: num(overview.uniqueImpression), uniqueClick: num(overview.uniqueClick), uniqueMediaPlayed: num(overview.uniqueMediaPlayed) },
      rawResponse: JSON.stringify(response),
    };
  }
  return { kind: 'no-tracking' };
}

async function saveReady(insightId: string, fetched: { numbers: InsightNumbers; rawResponse: string }): Promise<void> {
  await db
    .update(broadcastInsights)
    .set({ ...fetched.numbers, ...rates(fetched.numbers), rawResponse: fetched.rawResponse, status: 'ready', fetchedAt: jstNow() })
    .where(eq(broadcastInsights.id, insightId));
}

/** `GET /api/broadcasts/:id/insight` の data。無ければ null */
export async function getStoredInsight(broadcastId: string) {
  const insight = await latestInsight(broadcastId);
  if (!insight) return null;
  return {
    broadcastId: insight.broadcastId,
    delivered: insight.delivered,
    uniqueImpression: insight.uniqueImpression,
    uniqueClick: insight.uniqueClick,
    uniqueMediaPlayed: insight.uniqueMediaPlayed,
    openRate: insight.openRate,
    clickRate: insight.clickRate,
    status: insight.status,
    fetchedAt: insight.fetchedAt,
  };
}

/** `POST /api/broadcasts/:id/fetch-insight`。最新の insight 行を更新し、無ければ作る */
export async function refetchInsight(broadcastId: string) {
  const broadcast = await getBroadcastById(broadcastId);
  if (!broadcast) throw new ApiError(404, 'Broadcast not found');
  if (broadcast.status !== 'sent') throw new ApiError(400, 'Broadcast has not been sent yet');
  if (!broadcast.lineRequestId && !broadcast.aggregationUnit) {
    throw new ApiError(400, 'No line_request_id or aggregation_unit available for this broadcast');
  }
  const fetched = await fetchInsightFromLine(broadcast);
  if (fetched.kind === 'all-failed') throw new ApiError(502, 'All account insight fetches failed; please retry later');
  const ok = fetched.kind === 'ok' ? fetched : { numbers: { delivered: null, uniqueImpression: null, uniqueClick: null, uniqueMediaPlayed: null }, rawResponse: '{}' };
  const existing = await latestInsight(broadcastId);
  if (existing) {
    await saveReady(existing.id, ok);
  } else {
    const now = jstNow();
    await db.insert(broadcastInsights).values({
      id: crypto.randomUUID(),
      broadcastId,
      ...ok.numbers,
      ...rates(ok.numbers),
      rawResponse: ok.rawResponse,
      status: 'ready',
      fetchedAt: now,
      createdAt: now,
    });
  }
  return { ...ok.numbers, ...rates(ok.numbers) };
}

/** `GET /api/broadcasts/:id/per-account-stats`。insight は sent で unit があるときだけ、アカウントごとに並べて取る */
export async function perAccountStats(broadcastId: string) {
  const broadcast = await getBroadcastById(broadcastId);
  if (!broadcast) throw new ApiError(404, 'Broadcast not found');
  const accountIds =
    broadcast.targetType === 'multi-account-dedup' ? (parseJsonArray(broadcast.accountIds) ?? []) : broadcast.lineAccountId ? [broadcast.lineAccountId] : [];
  if (accountIds.length === 0) return [];

  const accountExpr = sql<string>`COALESCE(${messagesLog.lineAccountId}, ${friends.lineAccountId})`;
  const sentRows = await db
    .select({ accountId: accountExpr, sent: sql<number>`COUNT(*)` })
    .from(messagesLog)
    .innerJoin(friends, eq(friends.id, messagesLog.friendId))
    .where(and(eq(messagesLog.broadcastId, broadcastId), eq(messagesLog.direction, 'outgoing'), inArray(accountExpr, accountIds)))
    .groupBy(accountExpr);
  const sent = new Map(sentRows.map((r) => [r.accountId, Number(r.sent)]));
  const names = new Map(
    (await db.select({ id: lineAccounts.id, name: lineAccounts.name, token: lineAccounts.channelAccessToken }).from(lineAccounts).where(inArray(lineAccounts.id, accountIds))).map(
      (r) => [r.id, r] as const,
    ),
  );

  const insight = new Map<string, { uniqueImpression: number | null; uniqueClick: number | null }>();
  if (broadcast.status === 'sent' && broadcast.aggregationUnit && broadcast.sentAt) {
    const date = sentDateOf(broadcast.sentAt);
    const unit = broadcast.aggregationUnit;
    await Promise.all(
      accountIds.map(async (id) => {
        const account = names.get(id);
        if (!account) return;
        try {
          const { overview } = firstMessageOf(await new LineClient(account.token).getUnitInsight(unit, date, date));
          insight.set(id, { uniqueImpression: num(overview.uniqueImpression), uniqueClick: num(overview.uniqueClick) });
        } catch (error) {
          console.error(`[per-account-stats] account ${id} insight failed:`, error);
        }
      }),
    );
  }
  return accountIds.map((id) => ({
    accountId: id,
    accountName: names.get(id)?.name ?? id,
    sent: sent.get(id) ?? 0,
    uniqueImpression: insight.get(id)?.uniqueImpression ?? null,
    uniqueClick: insight.get(id)?.uniqueClick ?? null,
  }));
}

// ─── cron ────────────────────────────────────────────────────────────────────

const INSIGHT_INTERVAL_MS = 24 * 60 * 60_000;
const INSIGHT_DELAY_MS = 3 * 24 * 60 * 60_000;
let lastInsightRun = 0;

/** テスト用。24 時間の間引きを戻す */
export function resetInsightThrottle(): void {
  lastInsightRun = 0;
}

/** `+09:00` も `Z` も無い古い値は JST として読む */
function parseJstTime(value: string): number {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasZone ? value : `${value.replace(' ', 'T')}+09:00`).getTime();
}

/** 3 回目の失敗で failed、それまでは pending のまま回数を足す */
async function markInsightFailed(insightId: string, retryCount: number): Promise<void> {
  await db
    .update(broadcastInsights)
    .set({ retryCount: retryCount + 1, status: retryCount >= 2 ? 'failed' : 'pending' })
    .where(eq(broadcastInsights.id, insightId));
}

/**
 * 送ってから 3 日たった pending の insight を取る。isolate のメモリで 24 時間に1回に間引く（
 * 新しい isolate では毎回走るが、取れた行は ready になるので LINE を何度も呼ばない）。
 */
export async function processInsightFetch(ctx: JobContext): Promise<void> {
  const nowMs = ctx.now.getTime();
  if (nowMs - lastInsightRun < INSIGHT_INTERVAL_MS) return;
  lastInsightRun = nowMs;

  const pending = await db
    .select({ insight: broadcastInsights, broadcast: broadcasts })
    .from(broadcastInsights)
    .innerJoin(broadcasts, eq(broadcasts.id, broadcastInsights.broadcastId))
    .where(and(eq(broadcastInsights.status, 'pending'), sql`${broadcasts.sentAt} IS NOT NULL`));

  for (const { insight, broadcast } of pending) {
    if (nowMs - parseJstTime(broadcast.sentAt!) < INSIGHT_DELAY_MS) continue;
    try {
      const fetched = await fetchInsightFromLine(broadcast, ctx.lineClients, ctx.defaultLineClient);
      if (fetched.kind === 'ok') await saveReady(insight.id, fetched);
      else await markInsightFailed(insight.id, insight.retryCount);
    } catch (error) {
      ctx.logger.error(`[insight] fetch failed for broadcast ${broadcast.id}:`, error);
      await markInsightFailed(insight.id, insight.retryCount);
    }
  }
}
