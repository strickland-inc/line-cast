import { lineAccounts, messageTemplates, poolAccounts, scenarios, tags, trafficPools } from '@schema';
import { asc, db, desc, eq } from 'void/db';
import { refSummary, type RefSummary } from '../liff/analytics';
import { listEntryRoutes, serializeEntryRoute } from './entry-routes';
import { listTrackedLinks } from './tracked-links';

export type InflowSource = 'entry_route' | 'tracked_link' | 'orphan';

export interface InflowStats {
  friendCount: number;
  clickCount: number;
  latestAt: string | null;
}

export interface InflowRow {
  source: InflowSource;
  entryRouteId: string | null;
  refCode: string;
  name: string | null;
  poolId: string | null;
  tagId: string | null;
  scenarioId: string | null;
  introTemplateId: string | null;
  runAccountFriendAddScenarios: boolean | null;
  isActive: boolean;
  stats: InflowStats;
}

export interface PoolOption {
  id: string;
  name: string;
  slug: string;
  members: Array<{ lineAccountId: string; accountName: string }>;
}

export interface NamedOption {
  id: string;
  name: string;
}

export interface TagOption extends NamedOption {
  color: string;
}

type EntryRouteView = ReturnType<typeof serializeEntryRoute>;

export interface MergeInput {
  routes: EntryRouteView[];
  trackedLinks: Array<{ id: string; name: string; scenarioId: string | null; isActive: boolean }>;
  summary: RefSummary;
}

const NO_STATS: InflowStats = { friendCount: 0, clickCount: 0, latestAt: null };

export function mergeInflowRows({ routes, trackedLinks, summary }: MergeInput): InflowRow[] {
  const statsByRef = new Map(summary.routes.map((r) => [r.refCode, { friendCount: r.friendCount, clickCount: r.clickCount, latestAt: r.latestAt }]));
  const activeTracked = new Set(trackedLinks.filter((t) => t.isActive).map((t) => t.id));
  const rows = new Map<string, InflowRow>();
  for (const r of routes) {
    if (!r.isActive && activeTracked.has(r.refCode)) continue;
    rows.set(r.refCode, {
      source: 'entry_route',
      entryRouteId: r.id,
      refCode: r.refCode,
      name: r.name,
      poolId: r.poolId,
      tagId: r.tagId,
      scenarioId: r.scenarioId,
      introTemplateId: r.introTemplateId,
      runAccountFriendAddScenarios: r.runAccountFriendAddScenarios,
      isActive: r.isActive,
      stats: statsByRef.get(r.refCode) ?? NO_STATS,
    });
  }
  for (const t of trackedLinks) {
    if (rows.has(t.id) || !statsByRef.has(t.id) || !t.isActive) continue;
    rows.set(t.id, {
      source: 'tracked_link',
      entryRouteId: null,
      refCode: t.id,
      name: t.name,
      poolId: null,
      tagId: null,
      scenarioId: t.scenarioId,
      introTemplateId: null,
      runAccountFriendAddScenarios: true,
      isActive: true,
      stats: statsByRef.get(t.id)!,
    });
  }
  for (const s of summary.routes) {
    if (rows.has(s.refCode)) continue;
    rows.set(s.refCode, {
      source: 'orphan',
      entryRouteId: null,
      refCode: s.refCode,
      name: s.name,
      poolId: null,
      tagId: null,
      scenarioId: null,
      introTemplateId: null,
      runAccountFriendAddScenarios: null,
      isActive: true,
      stats: { friendCount: s.friendCount, clickCount: s.clickCount, latestAt: s.latestAt },
    });
  }
  return [...rows.values()];
}

export function filterRowsForAccount(rows: InflowRow[], accountId: string | null, pools: PoolOption[]): InflowRow[] {
  if (!accountId) return rows;
  const mainPool = pools.find((p) => p.slug === 'main');
  const belongs = (poolId: string | null) => {
    const target = pools.find((p) => p.id === (poolId ?? mainPool?.id));
    return target ? target.members.some((m) => m.lineAccountId === accountId) : false;
  };
  return rows.filter((r) => {
    if (r.stats.friendCount > 0) return true;
    if (r.source === 'orphan') return false;
    return belongs(r.poolId);
  });
}

export function sortRowsByLatest(rows: InflowRow[]): InflowRow[] {
  return [...rows].sort((a, b) => {
    const x = a.stats.latestAt ?? '';
    const y = b.stats.latestAt ?? '';
    if (!x && !y) return 0;
    if (!x) return 1;
    if (!y) return -1;
    return y.localeCompare(x);
  });
}

export async function listPoolOptions(): Promise<PoolOption[]> {
  const [pools, members] = await Promise.all([
    db.select({ id: trafficPools.id, name: trafficPools.name, slug: trafficPools.slug }).from(trafficPools).orderBy(asc(trafficPools.createdAt)),
    db
      .select({ poolId: poolAccounts.poolId, lineAccountId: poolAccounts.lineAccountId, accountName: lineAccounts.name })
      .from(poolAccounts)
      .innerJoin(lineAccounts, eq(lineAccounts.id, poolAccounts.lineAccountId))
      .where(eq(poolAccounts.isActive, 1))
      .orderBy(asc(poolAccounts.createdAt)),
  ]);
  return pools.map((p) => ({
    ...p,
    members: members.filter((m) => m.poolId === p.id).map((m) => ({ lineAccountId: m.lineAccountId, accountName: m.accountName })),
  }));
}

export async function listInflowFormOptions(): Promise<{ tags: TagOption[]; scenarios: NamedOption[]; templates: NamedOption[] }> {
  const [tagRows, scenarioRows, templateRows] = await Promise.all([
    db.select({ id: tags.id, name: tags.name, color: tags.color }).from(tags).orderBy(asc(tags.name)),
    db.select({ id: scenarios.id, name: scenarios.name }).from(scenarios).orderBy(desc(scenarios.createdAt)),
    db.select({ id: messageTemplates.id, name: messageTemplates.name }).from(messageTemplates).orderBy(desc(messageTemplates.createdAt)),
  ]);
  return { tags: tagRows, scenarios: scenarioRows, templates: templateRows };
}

export interface InflowListView {
  rows: InflowRow[];
  totalRows: number;
  totals: { totalFriends: number; friendsWithRef: number; friendsWithoutRef: number; linkCount: number };
  pools: PoolOption[];
}

export async function loadInflowList(accountId: string | null): Promise<InflowListView> {
  const [routes, tracked, summary, pools] = await Promise.all([
    listEntryRoutes(),
    listTrackedLinks(),
    refSummary(accountId ?? undefined),
    listPoolOptions(),
  ]);
  const merged = mergeInflowRows({
    routes: routes.map(serializeEntryRoute),
    trackedLinks: tracked.map((t) => ({ id: t.id, name: t.name, scenarioId: t.scenarioId, isActive: Boolean(t.isActive) })),
    summary,
  });
  return {
    rows: sortRowsByLatest(filterRowsForAccount(merged, accountId, pools)),
    totalRows: merged.length,
    totals: {
      totalFriends: summary.totalFriends,
      friendsWithRef: summary.friendsWithRef,
      friendsWithoutRef: summary.friendsWithoutRef,
      linkCount: routes.length,
    },
    pools,
  };
}

export function publicRefUrl(requestUrl: string, refCode: string): string {
  return `${new URL(requestUrl).origin}/r/${encodeURIComponent(refCode)}`;
}
