// アフィリエイトの案件。
import { affiliateLinks, affiliateOffers } from '@schema';
import { and, asc, db, desc, eq, sql } from 'void/db';
import { ApiError } from '../http';
import { DEFAULT_MILEAGE_PROGRAM_ID, ensureDefaultMileageProgram } from '../mileage';
import { jstNow } from '../time';
import { createAffiliateLink, getAffiliateOfferById, type AffiliateLinkRow, type AffiliateOfferRow } from './links';

export function serializeOffer(row: AffiliateOfferRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    rewardAmount: row.rewardAmount,
    rewardMiles: row.rewardMiles ?? 0,
    mileageProgramId: row.mileageProgramId ?? DEFAULT_MILEAGE_PROGRAM_ID,
    lineAccountId: row.lineAccountId,
    tagId: row.tagId,
    scenarioId: row.scenarioId,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
  };
}

export async function listAffiliateOffers(options: { activeOnly?: boolean } = {}): Promise<AffiliateOfferRow[]> {
  const query = db.select().from(affiliateOffers);
  return (options.activeOnly ? query.where(eq(affiliateOffers.isActive, 1)) : query).orderBy(desc(affiliateOffers.createdAt));
}

/** 有効な案件だけを id で引く（LIFF の自己登録の入口はこれで絞る） */
export async function getActiveAffiliateOffer(id: string): Promise<AffiliateOfferRow | null> {
  const [row] = await db
    .select()
    .from(affiliateOffers)
    .where(and(eq(affiliateOffers.id, id), eq(affiliateOffers.isActive, 1)))
    .limit(1);
  return row ?? null;
}

/** 案件 id → 名前。無効な案件も含める（発行済みのリンクの名前を引くため） */
export async function loadOfferNames(): Promise<Map<string, string>> {
  const rows = await db.select({ id: affiliateOffers.id, name: affiliateOffers.name }).from(affiliateOffers);
  return new Map(rows.map((r) => [r.id, r.name]));
}

function isReward(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** 本文は JSON をそのまま受ける（型の違う値は 400 か無視） */
export type OfferBody = Record<string, unknown>;

function checkRewards(body: OfferBody): void {
  if (body.rewardAmount !== undefined && !isReward(body.rewardAmount)) throw new ApiError(400, 'rewardAmount must be a non-negative integer');
  if (body.rewardMiles !== undefined && !isReward(body.rewardMiles)) throw new ApiError(400, 'rewardMiles must be a non-negative integer');
}

const nullableString = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export async function createAffiliateOffer(body: OfferBody): Promise<AffiliateOfferRow> {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new ApiError(400, 'name is required');
  checkRewards(body);
  await ensureDefaultMileageProgram();
  const [row] = await db
    .insert(affiliateOffers)
    .values({
      id: crypto.randomUUID(),
      name,
      description: typeof body.description === 'string' ? body.description : null,
      rewardAmount: isReward(body.rewardAmount) ? body.rewardAmount : 0,
      rewardMiles: isReward(body.rewardMiles) ? body.rewardMiles : 0,
      mileageProgramId: DEFAULT_MILEAGE_PROGRAM_ID,
      lineAccountId: nullableString(body.lineAccountId),
      tagId: nullableString(body.tagId),
      scenarioId: nullableString(body.scenarioId),
      isActive: 1,
      createdAt: jstNow(),
    })
    .returning();
  return row!;
}

export async function updateAffiliateOffer(id: string, body: OfferBody): Promise<AffiliateOfferRow> {
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) throw new ApiError(400, 'name cannot be empty');
  checkRewards(body);
  if (!(await getAffiliateOfferById(id))) throw new ApiError(404, 'Offer not found');
  const set: Partial<typeof affiliateOffers.$inferInsert> = {};
  if (typeof body.name === 'string') set.name = body.name.trim();
  const text = (v: unknown): v is string | null => v === null || typeof v === 'string';
  if (text(body.description)) set.description = body.description;
  if (isReward(body.rewardAmount)) set.rewardAmount = body.rewardAmount;
  if (isReward(body.rewardMiles)) set.rewardMiles = body.rewardMiles;
  if (text(body.lineAccountId)) set.lineAccountId = nullableString(body.lineAccountId);
  if (text(body.tagId)) set.tagId = nullableString(body.tagId);
  if (text(body.scenarioId)) set.scenarioId = nullableString(body.scenarioId);
  if (body.isActive !== undefined) set.isActive = body.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) await db.update(affiliateOffers).set(set).where(eq(affiliateOffers.id, id));
  const updated = await getAffiliateOfferById(id);
  if (!updated) throw new ApiError(404, 'Offer not found');
  return updated;
}

/** アフィリエイター × 案件のいちばん古いリンク */
export async function findOfferLink(affiliateId: string, offerId: string): Promise<AffiliateLinkRow | null> {
  const [row] = await db
    .select()
    .from(affiliateLinks)
    .where(and(eq(affiliateLinks.affiliateId, affiliateId), eq(affiliateLinks.offerId, offerId)))
    .orderBy(asc(affiliateLinks.createdAt), asc(affiliateLinks.id))
    .limit(1);
  return row ?? null;
}

/**
 * 案件に参加し、案件用のリンクを返す。既にあればそれを返す（何度呼んでも同じリンク）。
 * 同時に作られたら、いちばん古いものに寄せる。
 */
export async function enrollAffiliateInOffer(affiliateId: string, offer: AffiliateOfferRow): Promise<AffiliateLinkRow> {
  const existing = await findOfferLink(affiliateId, offer.id);
  if (existing) return existing;
  const created = await createAffiliateLink({ affiliateId, label: offer.name, lineAccountId: offer.lineAccountId ?? null, offerId: offer.id });
  return (await findOfferLink(affiliateId, offer.id)) ?? created;
}

/** `GET /api/affiliates/:id/links` の形。ここだけ snake_case の行に offer_name を足す */
export async function listAffiliateLinkRowsWithOfferName(affiliateId: string): Promise<Array<Record<string, unknown>>> {
  return db.all<Record<string, unknown>>(sql`
    SELECT al.id, al.affiliate_id, al.ref_code, al.label, al.line_account_id, al.is_active, al.created_at,
           al.click_count, al.offer_id, off.name AS offer_name
      FROM affiliate_links al
      LEFT JOIN affiliate_offers off ON off.id = al.offer_id
     WHERE al.affiliate_id = ${affiliateId}
     ORDER BY al.created_at DESC`);
}
