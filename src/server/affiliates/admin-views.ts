// /admin/affiliates の読み取りと、アフィリエイター作成時のリンク URL、リンクの削除、案件の削除。
// 既存の affiliates.ts・offers.ts・report.ts は変えず、ここから呼ぶ。
// - 公開のリンク URL は、保存したリンクのベース URL（account_settings）か、無ければ要求を受けた Worker の origin + /r
//   （env.WORKER_URL が無くても作成の応答で落ちない）
import { affiliateLinks, affiliateOffers, affiliates, friends, lineAccounts, scenarios, tags } from '@schema';
import { and, asc, db, desc, eq, sql } from 'void/db';
import { resolveLinkBaseUrl } from '../accounts';
import { ApiError } from '../http';
import { createAffiliateFromAdmin, listAffiliates, serializeAffiliate } from './affiliates';
import { createAffiliateLink } from './links';
import { getAllAffiliatesReport } from './report';

/** 一覧の行。アフィリエイターと、旧版レポート（全期間）の数字を合わせたもの */
export interface AffiliateListRow {
  id: string;
  name: string;
  code: string;
  commissionRate: number;
  isActive: boolean;
  friendId: string | null;
  createdAt: string;
  linkCount: number;
  clicks: number;
  friendAdds: number;
  conversions: number;
  revenue: number;
  /** 参考報酬 = 売上 × 率 / 100 */
  estimatedReward: number;
}

export async function listAffiliatesWithStats(): Promise<AffiliateListRow[]> {
  const [rows, report] = await Promise.all([listAffiliates(), getAllAffiliatesReport({})]);
  const byId = new Map(report.map((r) => [r.affiliateId, r]));
  return rows.map((row) => {
    const a = serializeAffiliate(row);
    const r = byId.get(a.id);
    const revenue = Number(r?.totalRevenue ?? 0);
    return {
      ...a,
      linkCount: Number(r?.linkCount ?? 0),
      clicks: Number(r?.totalClicks ?? 0),
      friendAdds: Number(r?.friendAdds ?? 0),
      conversions: Number(r?.totalConversions ?? 0),
      revenue,
      estimatedReward: Math.round((revenue * a.commissionRate) / 100),
    };
  });
}

/** リンクのベース URL（末尾は /r）。保存した設定が先、無ければ Worker 自身の origin */
export function affiliateLinkBase(requestOrigin: string): Promise<string> {
  return resolveLinkBaseUrl(requestOrigin);
}

export interface FriendCandidate {
  id: string;
  displayName: string | null;
  accountName: string | null;
  /** 既にアフィリエイター（選べない） */
  isAffiliate: boolean;
}

/** 作成の友だち検索（`GET /api/friends?search=&limit=20` と同じく表示名の部分一致、20件） */
export async function searchFriendCandidates(term: string, limit = 20): Promise<FriendCandidate[]> {
  const q = term.trim();
  if (!q) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = await db
    .select({
      id: friends.id,
      displayName: friends.displayName,
      accountName: lineAccounts.name,
      affiliateId: affiliates.id,
    })
    .from(friends)
    .leftJoin(lineAccounts, eq(lineAccounts.id, friends.lineAccountId))
    .leftJoin(affiliates, eq(affiliates.friendId, friends.id))
    .where(sql`${friends.displayName} LIKE ${pattern} ESCAPE '\\'`)
    .orderBy(desc(friends.createdAt))
    .limit(limit);
  return rows.map((r) => ({ id: r.id, displayName: r.displayName, accountName: r.accountName, isAffiliate: r.affiliateId !== null }));
}

/**
 * 管理画面から友だちをアフィリエイターにし、初回のリンクを発行する。
 * リンクの URL はこの要求の origin から組む（createAffiliateFromAdmin の中の env.WORKER_URL には頼らない）。
 */
export async function createAffiliateWithLink(input: { friendId: string; commissionRate?: number; requestOrigin: string }) {
  const { affiliate } = await createAffiliateFromAdmin({
    friendId: input.friendId,
    commissionRate: input.commissionRate,
    issueInitialLink: false,
  });
  const link = await createAffiliateLink({ affiliateId: affiliate.id });
  const base = await affiliateLinkBase(input.requestOrigin);
  return { affiliate: serializeAffiliate(affiliate), link: { refCode: link.refCode, url: `${base}/${link.refCode}` } };
}

/** 作成の直後に出す、いちばん古いリンク（初回リンク） */
export async function firstAffiliateLink(affiliateId: string, requestOrigin: string) {
  const [row] = await db
    .select({ refCode: affiliateLinks.refCode, name: affiliates.name })
    .from(affiliateLinks)
    .innerJoin(affiliates, eq(affiliates.id, affiliateLinks.affiliateId))
    .where(eq(affiliateLinks.affiliateId, affiliateId))
    .orderBy(asc(affiliateLinks.createdAt))
    .limit(1);
  if (!row) return null;
  const base = await affiliateLinkBase(requestOrigin);
  return { name: row.name, refCode: row.refCode, url: `${base}/${row.refCode}` };
}

export interface AffiliateLinkView {
  id: string;
  refCode: string;
  label: string | null;
  offerName: string | null;
  clickCount: number;
  isActive: boolean;
  url: string;
}

export async function listAffiliateLinkViews(affiliateId: string, requestOrigin: string): Promise<AffiliateLinkView[]> {
  const [rows, base] = await Promise.all([
    db
      .select({
        id: affiliateLinks.id,
        refCode: affiliateLinks.refCode,
        label: affiliateLinks.label,
        offerName: affiliateOffers.name,
        clickCount: affiliateLinks.clickCount,
        isActive: affiliateLinks.isActive,
      })
      .from(affiliateLinks)
      .leftJoin(affiliateOffers, eq(affiliateOffers.id, affiliateLinks.offerId))
      .where(eq(affiliateLinks.affiliateId, affiliateId))
      .orderBy(desc(affiliateLinks.createdAt)),
    affiliateLinkBase(requestOrigin),
  ]);
  return rows.map((r) => ({ ...r, isActive: Boolean(r.isActive), url: `${base}/${r.refCode}` }));
}

/**
 * リファラルリンクを1本消す。そのアフィリエイターのリンクでなければ 404。
 * CV の行は attributed_ref_code（文字）で残るので消えない。
 */
export async function deleteAffiliateLink(affiliateId: string, linkId: string): Promise<void> {
  const [row] = await db
    .select({ id: affiliateLinks.id })
    .from(affiliateLinks)
    .where(and(eq(affiliateLinks.id, linkId), eq(affiliateLinks.affiliateId, affiliateId)))
    .limit(1);
  if (!row) throw new ApiError(404, 'Affiliate link not found');
  await db.delete(affiliateLinks).where(eq(affiliateLinks.id, linkId));
}

/**
 * 案件を消す。発行済みのリンクは消さずに案件の紐付けだけ外す
 * （リンクを配った相手の流入と、過去の CV の帰属を残すため）。
 */
export async function deleteAffiliateOffer(id: string): Promise<void> {
  await db.batch([
    db.update(affiliateLinks).set({ offerId: null }).where(eq(affiliateLinks.offerId, id)),
    db.delete(affiliateOffers).where(eq(affiliateOffers.id, id)),
  ]);
}

export interface NamedOption {
  id: string;
  name: string;
}

/** 案件のフォームの選択肢（LINE アカウント、タグ、シナリオ） */
export async function listOfferFormOptions(): Promise<{ accounts: NamedOption[]; tags: NamedOption[]; scenarios: NamedOption[] }> {
  const [accountRows, tagRows, scenarioRows] = await Promise.all([
    db.select({ id: lineAccounts.id, name: lineAccounts.name }).from(lineAccounts).orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt)),
    db.select({ id: tags.id, name: tags.name }).from(tags).orderBy(asc(tags.name)),
    db.select({ id: scenarios.id, name: scenarios.name }).from(scenarios).orderBy(desc(scenarios.createdAt)),
  ]);
  return { accounts: accountRows, tags: tagRows, scenarios: scenarioRows };
}
