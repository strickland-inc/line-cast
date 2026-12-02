import { affiliateClicks, affiliateLinks, affiliates, conversionEvents, friends } from '@schema';
import { db, desc, eq } from 'void/db';
import { env } from 'void/env';
import { resolveLinkBaseUrl } from '../accounts';
import { ApiError } from '../http';
import { jstNow } from '../time';
import { createAffiliateLink, generateRefSlug, getAffiliateByFriendId, getAffiliateById, type AffiliateRow } from './links';

export function serializeAffiliate(row: AffiliateRow) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    commissionRate: row.commissionRate,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    friendId: row.friendId ?? null,
  };
}

export type SerializedAffiliate = ReturnType<typeof serializeAffiliate>;

export function uniqueViolation(error: unknown, column: string): boolean {
  const text = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return /UNIQUE constraint failed/i.test(text) && text.includes(column);
}

export async function listAffiliates(): Promise<AffiliateRow[]> {
  return db.select().from(affiliates).orderBy(desc(affiliates.createdAt));
}

export async function getAffiliateByCode(code: string): Promise<AffiliateRow | null> {
  const [row] = await db.select().from(affiliates).where(eq(affiliates.code, code)).limit(1);
  return row ?? null;
}

export async function insertAffiliate(input: { name: string; code: string; commissionRate?: number; friendId?: string | null }): Promise<AffiliateRow> {
  const [row] = await db
    .insert(affiliates)
    .values({
      id: crypto.randomUUID(),
      name: input.name,
      code: input.code,
      commissionRate: input.commissionRate ?? 0,
      isActive: 1,
      friendId: input.friendId ?? null,
      createdAt: jstNow(),
    })
    .returning();
  return row!;
}

export async function insertAffiliateWithRandomCode(input: { name: string; commissionRate?: number; friendId?: string | null }): Promise<AffiliateRow> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await insertAffiliate({ ...input, code: generateRefSlug(attempt <= 3 ? 6 : 8) });
    } catch (error) {
      if (attempt < 10 && uniqueViolation(error, 'affiliates.code')) continue;
      throw error;
    }
  }
}

const CODE_RE = /^[A-Za-z0-9]{4,}$/;

export interface CreateAffiliateBody {
  name?: string;
  code?: string;
  commissionRate?: number;
  friendId?: string;
  issueInitialLink?: boolean;
}

export async function createAffiliateFromAdmin(
  body: CreateAffiliateBody,
): Promise<{ affiliate: AffiliateRow; link?: { refCode: string; url: string } | null }> {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const friendId = typeof body.friendId === 'string' ? body.friendId.trim() : '';
  const commissionRate = typeof body.commissionRate === 'number' ? body.commissionRate : undefined;
  if (!name && !code && !friendId) throw new ApiError(400, 'name, code, or friendId is required');

  let resolvedName = name;
  if (friendId) {
    const [friend] = await db.select({ displayName: friends.displayName }).from(friends).where(eq(friends.id, friendId)).limit(1);
    if (!friend) throw new ApiError(404, 'Friend not found');
    if (!resolvedName) resolvedName = (friend.displayName || 'Affiliate').trim();
  }

  if (code && !friendId) {
    if (!CODE_RE.test(code)) throw new ApiError(400, 'code must be at least 4 alphanumeric characters');
    if (!resolvedName) throw new ApiError(400, 'name is required');
    try {
      return { affiliate: await insertAffiliate({ name: resolvedName, code, commissionRate }) };
    } catch (error) {
      if (uniqueViolation(error, 'affiliates.code')) throw new ApiError(409, 'このコードは既に使われています');
      throw error;
    }
  }

  if (friendId && (await getAffiliateByFriendId(friendId))) throw new ApiError(409, 'この友だちは既にアフィリエイターです');
  let affiliate: AffiliateRow;
  try {
    affiliate = await insertAffiliateWithRandomCode({ name: resolvedName || 'Affiliate', commissionRate, friendId: friendId || null });
  } catch (error) {
    if (friendId && (await getAffiliateByFriendId(friendId))) throw new ApiError(409, 'この友だちは既にアフィリエイターです');
    throw error;
  }

  const issue = typeof body.issueInitialLink === 'boolean' ? body.issueInitialLink : Boolean(friendId);
  if (!issue) return { affiliate, link: null };
  const link = await createAffiliateLink({ affiliateId: affiliate.id });
  const base = await resolveLinkBaseUrl(env.WORKER_URL);
  return { affiliate, link: { refCode: link.refCode, url: `${base}/${link.refCode}` } };
}

export async function updateAffiliate(
  id: string,
  updates: { name?: string; commissionRate?: number; isActive?: boolean },
): Promise<AffiliateRow | null> {
  const set: Partial<typeof affiliates.$inferInsert> = {};
  if (updates.name !== undefined) set.name = updates.name;
  if (updates.commissionRate !== undefined) set.commissionRate = updates.commissionRate;
  if (updates.isActive !== undefined) set.isActive = updates.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) await db.update(affiliates).set(set).where(eq(affiliates.id, id));
  return getAffiliateById(id);
}

export async function deleteAffiliate(id: string): Promise<void> {
  await db.batch([
    db.update(conversionEvents).set({ affiliateId: null }).where(eq(conversionEvents.affiliateId, id)),
    db.delete(affiliateLinks).where(eq(affiliateLinks.affiliateId, id)),
    db.delete(affiliateClicks).where(eq(affiliateClicks.affiliateId, id)),
    db.delete(affiliates).where(eq(affiliates.id, id)),
  ]);
}

export async function recordAffiliateClick(input: { code: string; url?: string | null; ipAddress: string | null }): Promise<void> {
  const affiliate = await getAffiliateByCode(input.code);
  if (!affiliate) throw new ApiError(404, 'Affiliate not found');
  await db.insert(affiliateClicks).values({
    id: crypto.randomUUID(),
    affiliateId: affiliate.id,
    url: input.url ?? null,
    ipAddress: input.ipAddress,
    createdAt: jstNow(),
  });
}

export async function listAffiliateLinks(affiliateId: string) {
  return db.select().from(affiliateLinks).where(eq(affiliateLinks.affiliateId, affiliateId)).orderBy(desc(affiliateLinks.createdAt));
}
