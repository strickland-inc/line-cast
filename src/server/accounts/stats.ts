import { broadcasts, friendScenarios, friends, messagesLog } from '@schema';
import { and, count, db, eq, gte, isNotNull, isNull, or, sum } from 'void/db';
import { LineClient, type FollowersInsight } from '../line';
import { listLineAccountRows } from './line-accounts';
import { serializeLineAccount, type LineAccountRow, type SerializedLineAccount } from './serialize';

const JST_OFFSET_MS = 9 * 3600_000;

export function monthStartJst(now: Date = new Date()): string {
  return `${new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 7)}-01T00:00:00.000`;
}

export function jstYyyyMmDd(daysAgo: number, now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS - daysAgo * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}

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

export async function countDeliverableAudience(lineAccountId: string, includeLegacyNullRows: boolean): Promise<number> {
  const accountMatch = includeLegacyNullRows
    ? or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId))
    : eq(friends.lineAccountId, lineAccountId);
  const [row] = await db.select({ n: count() }).from(friends).where(and(eq(friends.isFollowing, 1), accountMatch));
  return row?.n ?? 0;
}

export interface LineAccountListItem extends SerializedLineAccount {
  displayName: string;
  pictureUrl: string | null;
  basicId: string | null;
  stats: { friendCount: number; activeScenarios: number; messagesThisMonth: number };
}

async function fetchBotProfile(token: string): Promise<{ displayName?: string; pictureUrl?: string; basicId?: string }> {
  try {
    const info = await new LineClient(token).getBotInfo();
    return { displayName: info?.displayName, pictureUrl: info?.pictureUrl, basicId: info?.basicId };
  } catch {
    return {};
  }
}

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

export interface FollowerInsightResult {
  lineAccountId: string;
  date: string;
  status: string;
  followers: number | null;
  targetedReaches: number | null;
  blocks: number | null;
}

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

async function getFollowersInsightCached(client: LineClient, lineAccountId: string, date: string): Promise<FollowersInsight> {
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const key = `https://line-harness.internal/insight-cache/${encodeURIComponent(lineAccountId)}/${date}`;
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return (await hit.json()) as FollowersInsight;
    } catch {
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
    }
  }
  return insight;
}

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

export async function getDeliveryHealth(now: Date = new Date()): Promise<DeliveryHealth> {
  const active = (await listLineAccountRows()).filter((row) => row.isActive === 1);
  const singleAccountInstall = active.length <= 1;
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

      const status = insightRaw === null ? 'error' : insightRaw.status === 'ready' ? 'ready' : 'unready';
      const insight = status === 'ready' ? insightRaw : null;
      const prev = prevInsightRaw?.status === 'ready' ? prevInsightRaw : null;
      const followers = insight?.followers ?? null;
      const blocks = insight?.blocks ?? null;
      const targetedReaches = insight?.targetedReaches ?? null;
      const prevFollowers = prev?.followers ?? null;
      const prevBlocks = prev?.blocks ?? null;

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
