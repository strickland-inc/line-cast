// LINE プランの月間上限の検知と通知。
// 自前の上限（quota.ts）とは別物。残量不足で一斉配信が全滅しても誰も気づけない事態を防ぐ。
//
// 検知するところ: 定期のヘルスチェック（health.ts）、内部の一斉配信の送信前、プロキシの一斉送信（line-proxy.ts）。
// どれも notifyQuotaAlert に合流し、notifications に行を作り、quota_alert を購読する送信 Webhook へ POST する。
import { friends, lineAccounts, notificationRules, notifications, outgoingWebhooks } from '@schema';
import { and, count, db, eq, gte, isNull, like, or, sql } from 'void/db';
import { LINE_MONTHLY_LIMIT_MESSAGE } from '../line/errors';
import { jstNow, toJstString } from '../time';
import { monthStartJst } from './quota';

export { LINE_MONTHLY_LIMIT_MESSAGE };

export const QUOTA_ALERT_EVENT = 'quota_alert';

export interface PlanQuotaSnapshot {
  limit: number;
  consumption: number;
  remaining: number;
}

export interface PlanQuotaShortfall extends PlanQuotaSnapshot {
  audience: number;
}

/** getMessageQuota と getMessageQuotaConsumption だけを使う（LineClient がそのまま当てはまる） */
export interface PlanQuotaClient {
  getMessageQuota(): Promise<{ type: string; value?: number }>;
  getMessageQuotaConsumption(): Promise<{ totalUsage: number }>;
}

/** 送信前の検査が残量不足で送信を止めたことを表す */
export class LinePlanQuotaError extends Error {
  constructor(readonly shortfall: PlanQuotaShortfall) {
    super(`line_plan_quota_insufficient: remaining=${shortfall.remaining} audience=${shortfall.audience}`);
    this.name = 'LinePlanQuotaError';
  }
}

// 残量の読み取りの短いキャッシュ。プロキシの multicast は 500 人ずつ呼ばれるので、毎回 quota API を
// 2 回叩かないようにする。consumption は LINE 側でも反映が遅れるので、30 秒の古さは判定を変えない。
const SNAPSHOT_TTL_MS = 30_000;
const SNAPSHOT_CACHE_MAX = 200;
const snapshotCache = new Map<string, { expires: number; value: PlanQuotaSnapshot | null }>();

/** テスト用。残量のキャッシュを消す */
export function clearPlanQuotaCache(): void {
  snapshotCache.clear();
}

/**
 * プランの上限・消費・残量。上限なしのプラン（type が limited でない）は null。
 * API の失敗は投げる（通すか止めるかは呼び出し側が決める）。cacheKey を渡すと 30 秒キャッシュする。
 */
export async function readPlanQuotaSnapshot(client: PlanQuotaClient, cacheKey?: string): Promise<PlanQuotaSnapshot | null> {
  if (cacheKey) {
    const cached = snapshotCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
  }
  const [quota, consumption] = await Promise.all([client.getMessageQuota(), client.getMessageQuotaConsumption()]);
  const value =
    quota.type !== 'limited' || typeof quota.value !== 'number'
      ? null
      : {
          limit: quota.value,
          consumption: consumption.totalUsage,
          remaining: Math.max(0, quota.value - consumption.totalUsage),
        };
  if (cacheKey) {
    if (snapshotCache.size >= SNAPSHOT_CACHE_MAX) snapshotCache.clear();
    snapshotCache.set(cacheKey, { expires: Date.now() + SNAPSHOT_TTL_MS, value });
  }
  return value;
}

type Audience = number | (() => Promise<number>);

async function resolveAudience(audience: Audience): Promise<number> {
  return typeof audience === 'function' ? audience() : audience;
}

/**
 * 残量が audience 人への一斉送信に足りなければ不足の中身を返す。足りる、上限なし、確認の失敗は null（fail-open）。
 * 確認 API の一時障害を全配信の停止に変えないため。ただし残量 0 は人数に関係なく不足が確定するので、
 * 人数の数え上げが失敗しても止める（人数は表示用に 0 で埋める）。
 */
export async function getLinePlanQuotaShortfall(
  client: PlanQuotaClient,
  audience: Audience,
  cacheKey?: string,
): Promise<PlanQuotaShortfall | null> {
  let snapshot: PlanQuotaSnapshot | null;
  try {
    snapshot = await readPlanQuotaSnapshot(client, cacheKey);
  } catch (error) {
    console.error('[quota-alert] LINE plan quota check failed (fail-open):', error);
    return null;
  }
  if (!snapshot) return null;

  if (snapshot.remaining === 0) {
    let audienceCount = 0;
    try {
      audienceCount = await resolveAudience(audience);
    } catch (error) {
      console.error('[quota-alert] audience count failed (blocking anyway):', error);
    }
    return { ...snapshot, audience: audienceCount };
  }

  try {
    const audienceCount = await resolveAudience(audience);
    return audienceCount > 0 && snapshot.remaining < audienceCount ? { ...snapshot, audience: audienceCount } : null;
  } catch (error) {
    console.error('[quota-alert] audience count failed (fail-open):', error);
    return null;
  }
}

/**
 * 全員配信 1 回分の需要（配信できる友だちの数）。line_account_id が NULL の古い行は、
 * 1 アカウントの運用では友だちの本体なので含め、複数アカウントでは含めない
 * （共有の NULL 行で全アカウントの需要が水増しされ、送れる配信を誤って止めるため）。
 */
export async function countDeliverableAudience(lineAccountId: string | null, includeLegacyNullRows: boolean): Promise<number> {
  const scope = lineAccountId
    ? includeLegacyNullRows
      ? or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId))
      : eq(friends.lineAccountId, lineAccountId)
    : undefined;
  const [row] = await db.select({ n: count() }).from(friends).where(and(eq(friends.isFollowing, 1), scope));
  return row?.n ?? 0;
}

/** 有効なアカウントが 1 つ以下の運用か */
export async function isSingleAccountInstall(): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(lineAccounts).where(eq(lineAccounts.isActive, 1));
  return (row?.n ?? 0) <= 1;
}

/**
 * 全員配信の検査に使う人数（遅延）。内部の一斉配信とプロキシが同じ定義を使う。
 * knownSingleInstall を渡すと有効なアカウントの数え直しを省く。
 */
export function allTargetGuardAudience(accountId: string | null, knownSingleInstall?: boolean): () => Promise<number> {
  return async () => {
    if (!accountId) return countDeliverableAudience(null, true);
    const single = knownSingleInstall ?? (await isSingleAccountInstall());
    return countDeliverableAudience(accountId, single);
  };
}

export type QuotaAlertSource = 'health-check' | 'pre-send' | 'upstream-429' | 'proxy-pre-send' | 'proxy-upstream-429';

export interface QuotaAlertInput {
  /** アカウントが分からない（env のトークン）ときは 'default' */
  lineAccountId: string;
  accountName?: string | null;
  shortfall: PlanQuotaShortfall;
  source: QuotaAlertSource;
  broadcastId?: string;
  broadcastTitle?: string;
}

/**
 * source ごとの重複の抑え方。null は毎回通知する。
 * - health-check: 同じアカウントで JST の月に 1 回（LINE の上限は月初に戻る）
 * - pre-send・upstream-429: 毎回（配信を実際に止めた事象なので、握りつぶすと、止まったことに誰も気づけない）
 * - proxy-*: 同種（metadata.source が proxy- で始まる）の通知に対して 1 時間に 1 回。外部のクライアントは 429 を機械的に再試行するため
 */
const DEDUP: Record<QuotaAlertSource, { since: () => string; sourcePrefix?: string } | null> = {
  'health-check': { since: () => monthStartJst() },
  'pre-send': null,
  'upstream-429': null,
  'proxy-pre-send': { since: () => toJstString(new Date(Date.now() - 3600_000)), sourcePrefix: 'proxy-' },
  'proxy-upstream-429': { since: () => toJstString(new Date(Date.now() - 3600_000)), sourcePrefix: 'proxy-' },
};

const TITLES: Record<QuotaAlertSource, (name: string) => string> = {
  'health-check': (name) => `LINEプラン月間クォータ不足: ${name}`,
  'pre-send': (name) => `一斉配信を中止: LINEプランクォータ不足 (${name})`,
  'upstream-429': (name) => `一斉配信がLINEクォータ超過で失敗 (${name})`,
  'proxy-pre-send': (name) => `プロキシ経由の一斉送信を中止: LINEプランクォータ不足 (${name})`,
  'proxy-upstream-429': (name) => `プロキシ経由の一斉送信がLINEクォータ超過で失敗 (${name})`,
};

function alertBody(input: QuotaAlertInput): string {
  const { shortfall } = input;
  // audience 0 は「人数を数えていない」の印。0 人と書かず、人数の節を省く
  const audienceClause =
    shortfall.audience > 0 ? `配信対象 約${shortfall.audience}人に足りず、一括配信が失敗します。` : '一括配信が失敗します。';
  // limit 0 は「超過の事実だけ分かり、残量は取れなかった」。0 通 / 0 通 と誤解させない
  const detail =
    shortfall.limit > 0
      ? `残り${shortfall.remaining}通 / 上限${shortfall.limit}通 (消費${shortfall.consumption}通)。${audienceClause}` +
        'LINE Official Account Manager で追加メッセージ購入かプラン変更を検討してください。'
      : 'LINEプランの月間クォータを超過しています (残量の詳細は取得できませんでした)。' +
        'LINE Official Account Manager で消費状況を確認し、追加メッセージ購入かプラン変更を検討してください。';
  if (input.broadcastTitle && input.source === 'pre-send') {
    return `一斉配信「${input.broadcastTitle}」を送信前に中止しました。${detail}`;
  }
  if (input.broadcastTitle && input.source === 'upstream-429') {
    return `一斉配信「${input.broadcastTitle}」がLINEのクォータ超過 (429) で失敗し、下書きに戻しました。${detail}`;
  }
  return detail;
}

async function alreadyNotified(input: QuotaAlertInput): Promise<boolean> {
  const dedup = DEDUP[input.source];
  if (!dedup) return false;
  const [row] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.eventType, QUOTA_ALERT_EVENT),
        eq(notifications.lineAccountId, input.lineAccountId),
        gte(notifications.createdAt, dedup.since()),
        dedup.sourcePrefix ? like(sql`json_extract(${notifications.metadata}, '$.source')`, `${dedup.sourcePrefix}%`) : undefined,
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function hmacHex(secret: string, body: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** event_types に quota_alert か `*` を持つ、有効な送信 Webhook */
async function quotaAlertSubscribers(): Promise<Array<typeof outgoingWebhooks.$inferSelect>> {
  const rows = await db.select().from(outgoingWebhooks).where(eq(outgoingWebhooks.isActive, 1));
  return rows.filter((row) => {
    try {
      const types: unknown = JSON.parse(row.eventTypes);
      return Array.isArray(types) && (types.includes(QUOTA_ALERT_EVENT) || types.includes('*'));
    } catch {
      return false;
    }
  });
}

/**
 * 送信 Webhook へ POST する（形は line-harness-oss の送信 Webhook と同じ: `{event,timestamp,data}`、
 * secret があれば本文の HMAC-SHA256 の16進を `X-Webhook-Signature` に付ける）。2xx で受けた数を返す。
 */
async function deliverToSubscribers(
  subscribers: Array<typeof outgoingWebhooks.$inferSelect>,
  eventData: Record<string, unknown>,
): Promise<number> {
  let delivered = 0;
  for (const webhook of subscribers) {
    try {
      const body = JSON.stringify({ event: QUOTA_ALERT_EVENT, timestamp: jstNow(), data: { eventData } });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (webhook.secret) headers['X-Webhook-Signature'] = await hmacHex(webhook.secret, body);
      const res = await fetch(webhook.url, { method: 'POST', headers, body });
      await res.body?.cancel();
      if (res.ok) delivered += 1;
      else console.error(`[quota-alert] outgoing webhook ${webhook.id} failed: HTTP ${res.status}`);
    } catch (error) {
      console.error(`[quota-alert] outgoing webhook ${webhook.id} failed:`, error);
    }
  }
  return delivered;
}

/**
 * 残量不足を運用者に知らせる。通知したら true、重複で抑えたか失敗したら false。
 * notifications には dashboard の行（status sent）を必ず作り、有効な quota_alert ルールのチャネルごとにも行を作る。
 * webhook チャネルは 1 件以上届いたときだけ sent、届かなければ failed。ほかの未実装のチャネルは pending。
 * 呼び出し側（ヘルスチェックや送信）を壊さないよう、例外は投げない。
 */
export async function notifyQuotaAlert(input: QuotaAlertInput): Promise<boolean> {
  try {
    if (await alreadyNotified(input)) return false;

    const name = input.accountName || input.lineAccountId;
    const title = TITLES[input.source](name);
    const body = alertBody(input);
    const broadcastPart = input.broadcastId ? { broadcastId: input.broadcastId } : {};
    const metadata = JSON.stringify({ lineAccountId: input.lineAccountId, source: input.source, ...input.shortfall, ...broadcastPart });

    const rules = (await db.select().from(notificationRules).where(and(eq(notificationRules.eventType, QUOTA_ALERT_EVENT), eq(notificationRules.isActive, 1)))).filter(
      (rule) => !rule.lineAccountId || rule.lineAccountId === input.lineAccountId,
    );
    const byChannel = new Map<string, string | null>([['dashboard', null]]);
    for (const rule of rules) {
      let channels: unknown;
      try {
        channels = JSON.parse(rule.channels);
      } catch {
        channels = [];
      }
      if (!Array.isArray(channels)) continue;
      for (const channel of channels) {
        if (typeof channel === 'string' && !byChannel.has(channel)) byChannel.set(channel, rule.id);
      }
    }

    const subscribers = await quotaAlertSubscribers();
    const delivered =
      subscribers.length > 0
        ? await deliverToSubscribers(subscribers, {
            lineAccountId: input.lineAccountId,
            accountName: input.accountName ?? null,
            source: input.source,
            title,
            body,
            ...input.shortfall,
            ...broadcastPart,
          })
        : 0;

    const createdAt = jstNow();
    for (const [channel, ruleId] of byChannel) {
      const status = channel === 'dashboard' ? 'sent' : channel === 'webhook' ? (delivered > 0 ? 'sent' : 'failed') : 'pending';
      await db.insert(notifications).values({
        id: crypto.randomUUID(),
        ruleId,
        eventType: QUOTA_ALERT_EVENT,
        title,
        body,
        channel,
        status,
        metadata,
        lineAccountId: input.lineAccountId,
        createdAt,
      });
    }
    return true;
  } catch (error) {
    console.error(`[quota-alert] notifyQuotaAlert failed (account ${input.lineAccountId}):`, error);
    return false;
  }
}
