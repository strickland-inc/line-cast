// /admin/inflow-links と /admin/inflow-links/detail の読み取り。
// entry_routes・tracked_links・未登録の ref を1つの一覧にする処理と、選択中のアカウントで絞る処理。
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
  /** entry_route の行だけ。編集・削除・詳細の対象 */
  entryRouteId: string | null;
  refCode: string;
  /** 未登録の ref で名前も無ければ null（画面は「(未登録)」と出す） */
  name: string | null;
  poolId: string | null;
  tagId: string | null;
  scenarioId: string | null;
  introTemplateId: string | null;
  /** entry_route は保存した値。tracked_link は常に並走（true）。orphan は null */
  runAccountFriendAddScenarios: boolean | null;
  isActive: boolean;
  stats: InflowStats;
}

export interface PoolOption {
  id: string;
  name: string;
  slug: string;
  /** 有効な所属アカウント（名前と id） */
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

/**
 * 3種の行を ref_code で1つにまとめる。優先は applyRefAttribution と同じ entry_route → tracked_link → 未登録。
 * - 停止中の entry_route と有効な tracked_link が同じ ref なら、実際に動く tracked_link を出す
 * - tracked_link は実流入がある分だけ、かつ有効な分だけ出す（/t の計測だけのリンクを並べない）
 */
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

/**
 * 選択中のアカウントの行だけにする。
 * - 実流入がある行は出す（ref-summary はアカウントで絞った数なので、そのアカウントの流入）
 * - 未登録の ref は実流入がある分だけ
 * - 登録済みの行は、送り先 Pool（未設定なら slug `main` の Pool）に選択中のアカウントが有効で所属していれば出す
 */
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

/** 最新追加の新しい順。流入の無い行は末尾 */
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

/** Pool と、有効な所属アカウント。編集の選択肢と絞り込みの両方に使う */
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

/** 編集のダイアログの選択肢（タグ・シナリオ・テンプレート） */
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
  /** 絞る前の行の数（「全 M 件中」） */
  totalRows: number;
  totals: { totalFriends: number; friendsWithRef: number; friendsWithoutRef: number; linkCount: number };
  pools: PoolOption[];
}

/** 一覧の全部。ref-summary は選択中のアカウントで絞る */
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

/** 公開 URL `<Worker の origin>/r/<refCode>`。管理画面と同じ Worker が /r を受けるので、リクエストの origin を使う */
export function publicRefUrl(requestUrl: string, refCode: string): string {
  return `${new URL(requestUrl).origin}/r/${encodeURIComponent(refCode)}`;
}
