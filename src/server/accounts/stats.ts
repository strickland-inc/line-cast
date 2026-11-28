// アカウント一覧の集計、配信の健康状態、フォロワー統計。
import { broadcasts, friendScenarios, friends, messagesLog } from '@schema';
import { and, count, db, eq, gte, isNotNull, isNull, or, sum } from 'void/db';
import { LineClient, type FollowersInsight } from '../line';
import { listLineAccountRows } from './line-accounts';
import { serializeLineAccount, type LineAccountRow, type SerializedLineAccount } from './serialize';

const JST_OFFSET_MS = 9 * 3600_000;

/** JST の月初（`YYYY-MM-01T00:00:00.000`）。messages_log の created_at と同じ書き方で比べる */
export function monthStartJst(now: Date = new Date()): string {
  return `${new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 7)}-01T00:00:00.000`;
}

/** `daysAgo` 日前の JST の日付（yyyyMMdd） */
export function jstYyyyMmDd(daysAgo: number, now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS - daysAgo * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * アカウントの今月の送信数（LINE の「配信済みメッセージ数」の概算）。定義:
 * push 系の messages_log（friends.line_account_id で結ぶ。古い行は ml.line_account_id を持たない）と、
 * messages_log を書かない全員配信（target_type='all' で line_request_id のあるもの）の success_count の和。
 */
export async function countAccountMonthlyMessages(lineAccountId: string, now: Date = new Date()): Promise<number> {
  const cutoff = monthStartJst(now);
  const [logs, sent] = await Promise.all([
    db
      .select({ n: count() })
      .from(messagesLog)
      .innerJoin(friends, eq(friends.id, messagesLog.friendId))
      .where(
        and(
          eq(messagesLog.direction, 'outgoing'),
          or(isNull(messagesLog.deliveryType), eq(messagesLog.deliveryType, 'push')),
          gte(messagesLog.createdAt, cutoff),
          eq(friends.lineAccountId, lineAccountId),
        ),
      ),
    db
      .select({ n: sum(broadcasts.successCount) })
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.targetType, 'all'),
          isNotNull(broadcasts.lineRequestId),
          gte(broadcasts.sentAt, cutoff),
          eq(broadcasts.lineAccountId, lineAccountId),
        ),
      ),
  ]);
  return (logs[0]?.n ?? 0) + Number(sent[0]?.n ?? 0);
}

/** 配信できる友だちの数。単一アカウントの運用では line_account_id が NULL の古い行も数える */
export async function countDeliverableAudience(lineAccountId: string, includeLegacyNullRows: boolean): Promise<number> {
  const accountMatch = includeLegacyNullRows
    ? or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId))
    : eq(friends.lineAccountId, lineAccountId);
  const [row] = await db.select({ n: count() }).from(friends).where(and(eq(friends.isFollowing, 1), accountMatch));
  return row?.n ?? 0;
}

// ─── 一覧 ───────────────────────────────────────────────────────────────────

export interface LineAccountListItem extends SerializedLineAccount {
  displayName: string;
  pictureUrl: string | null;
  basicId: string | null;
  stats: { friendCount: number; activeScenarios: number; messagesThisMonth: number };
}

/** bot のプロフィール。失敗は空（一覧を止めない） */
async function fetchBotProfile(token: string): Promise<{ displayName?: string; pictureUrl?: string; basicId?: string }> {
  try {
    const info = await new LineClient(token).getBotInfo();
    return { displayName: info?.displayName, pictureUrl: info?.pictureUrl, basicId: info?.basicId };
  } catch {
    return {};
  }
}

/** 全アカウント（無効も含む）を display_order、created_at の順に、LINE のプロフィールと集計つきで返す */
export async function listLineAccountsWithStats(): Promise<LineAccountListItem[]> {
  const rows = await listLineAccountRows();
  return Promise.all(
    rows.map(async (row) => {
      const [profile, friendRows, scenarioRows, messagesThisMonth] = await Promise.all([
        fetchBotProfile(row.channelAccessToken),
        db.select({ n: count() }).from(friends).where(and(eq(friends.isFollowing, 1), eq(friends.lineAccountId, row.id))),
        db
          .select({ n: count() })
          .from(friendScenarios)
          .innerJoin(friends, eq(friends.id, friendScenarios.friendId))
          .where(and(eq(friendScenarios.status, 'active'), eq(friends.lineAccountId, row.id))),
        countAccountMonthlyMessages(row.id),
      ]);
      return {
        ...serializeLineAccount(row),
        displayName: profile.displayName || row.name,
        pictureUrl: profile.pictureUrl || null,
        basicId: profile.basicId || null,
        stats: {
          friendCount: friendRows[0]?.n ?? 0,
          activeScenarios: scenarioRows[0]?.n ?? 0,
          messagesThisMonth,
        },
      };
    }),
  );
}

// ─── フォロワー統計 ─────────────────────────────────────────────────────────

export interface FollowerInsightResult {
  lineAccountId: string;
  date: string;
  status: string;
  followers: number | null;
  targetedReaches: number | null;
  blocks: number | null;
}

/** 指定日のフォロワー統計（キャッシュしない）。LINE の失敗は呼び出し側が 502 にする */
export async function getFollowerInsight(account: LineAccountRow, date: string): Promise<FollowerInsightResult> {
  const insight = await new LineClient(account.channelAccessToken).getFollowersInsight(date);
  return {
    lineAccountId: account.id,
    date,
    status: insight.status,
    followers: typeof insight.followers === 'number' ? insight.followers : null,
    targetedReaches: typeof insight.targetedReaches === 'number' ? insight.targetedReaches : null,
    blocks: typeof insight.blocks === 'number' ? insight.blocks : null,
  };
}

/**
 * フォロワー統計を Workers Cache に 6 時間置く。insight の API は 1 時間 60 回までと少なく、
 * 過去の日付で ready になった値は変わらないので、ready だけを置く。Cache が無い環境（テスト）では毎回取る。
 */
async function getFollowersInsightCached(client: LineClient, lineAccountId: string, date: string): Promise<FollowersInsight> {
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const key = `https://line-harness.internal/insight-cache/${encodeURIComponent(lineAccountId)}/${date}`;
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return (await hit.json()) as FollowersInsight;
    } catch {
      // キャッシュの失敗で画面を止めない
    }
  }
  const insight = await client.getFollowersInsight(date);
  if (cache && insight.status === 'ready') {
    try {
      await cache.put(
        key,
        new Response(JSON.stringify(insight), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=21600' },
        }),
      );
    } catch {
      // 置けなければ次に取り直すだけ
    }
  }
  return insight;
}

// ─── 配信の健康状態 ─────────────────────────────────────────────────────────

export interface DeliveryHealthAccount {
  lineAccountId: string;
  name: string;
  quota: { type: string | null; limit: number | null; consumption: number | null; remaining: number | null };
  quotaAlert: boolean;
  insight: {
    status: 'ready' | 'unready' | 'error';
    date: string | null;
    followers: number | null;
    targetedReaches: number | null;
    blocks: number | null;
    followersDelta: number | null;
    blocksDelta: number | null;
  };
  messagesThisMonth: number | null;
  errors: string[];
}

export interface DeliveryHealth {
  insightDate: string;
  accounts: DeliveryHealthAccount[];
}

/**
 * 有効なアカウントごとの、LINE プランの残量、フォロワーとブロック（前日比つき）、今月の送信数。
 * 一部の取得に失敗しても、その項目を null にして errors に名前を入れる（1 つの失効したトークンで画面全体を空にしない）。
 * quotaAlert は「残量で全員配信 1 回分を賄えない」状態（残り 0 か、残り < 配信できる人数）。
 */
export async function getDeliveryHealth(now: Date = new Date()): Promise<DeliveryHealth> {
  const active = (await listLineAccountRows()).filter((row) => row.isActive === 1);
  const singleAccountInstall = active.length <= 1;
  // フォロワー統計は締まった JST の日だけ ready になる。前日と、前日比のための前々日
  const insightDate = jstYyyyMmDd(1, now);
  const prevInsightDate = jstYyyyMmDd(2, now);

  const accounts = await Promise.all(
    active.map(async (account): Promise<DeliveryHealthAccount> => {
      const client = new LineClient(account.channelAccessToken);
      const [quotaRes, consumptionRes, insightRes, prevInsightRes, msgRes, audienceRes] = await Promise.allSettled([
        client.getMessageQuota(),
        client.getMessageQuotaConsumption(),
        getFollowersInsightCached(client, account.id, insightDate),
        getFollowersInsightCached(client, account.id, prevInsightDate),
        countAccountMonthlyMessages(account.id, now),
        countDeliverableAudience(account.id, singleAccountInstall),
      ]);

      const errors: string[] = [];
      const take = <T>(result: PromiseSettledResult<T>, name: string): T | null => {
        if (result.status === 'fulfilled') return result.value;
        errors.push(name);
        return null;
      };
      const quota = take(quotaRes, 'quota');
      const consumptionData = take(consumptionRes, 'consumption');
      const insightRaw = take(insightRes, 'insight');
      const prevInsightRaw = take(prevInsightRes, 'prevInsight');
      const messagesThisMonth = take(msgRes, 'messagesThisMonth');
      const deliverable = take(audienceRes, 'friendCount');

      const limit = quota?.type === 'limited' && typeof quota.value === 'number' ? quota.value : null;
      const consumption = consumptionData?.totalUsage ?? null;
      const remaining = limit !== null && consumption !== null ? Math.max(0, limit - consumption) : null;

      // unready（LINE がまだ集計していない）は失敗と別の状態。画面は「集計待ち」と出す
      const status = insightRaw === null ? 'error' : insightRaw.status === 'ready' ? 'ready' : 'unready';
      const insight = status === 'ready' ? insightRaw : null;
      const prev = prevInsightRaw?.status === 'ready' ? prevInsightRaw : null;
      const followers = insight?.followers ?? null;
      const blocks = insight?.blocks ?? null;
      const targetedReaches = insight?.targetedReaches ?? null;
      const prevFollowers = prev?.followers ?? null;
      const prevBlocks = prev?.blocks ?? null;

      // 全員配信は配信できる友だち 1 人につき 1 通。統計が無ければ DB の友だち数で代える
      const audience = targetedReaches ?? deliverable ?? null;
      const quotaAlert =
        quota?.type === 'limited' && remaining !== null && (remaining === 0 || (audience !== null && remaining < audience));

      return {
        lineAccountId: account.id,
        name: account.name,
        quota: { type: quota?.type ?? null, limit, consumption, remaining },
        quotaAlert,
        insight: {
          status,
          date: insight ? insightDate : null,
          followers,
          targetedReaches,
          blocks,
          followersDelta: followers !== null && prevFollowers !== null ? followers - prevFollowers : null,
          blocksDelta: blocks !== null && prevBlocks !== null ? blocks - prevBlocks : null,
        },
        messagesThisMonth,
        errors,
      };
    }),
  );
  return { insightDate, accounts };
}
