import { affiliateLinks, affiliateOffers, affiliates } from '@schema';
import { db, eq, sql } from 'void/db';
import { jstNow } from '../time';

export type AffiliateRow = typeof affiliates.$inferSelect;
export type AffiliateLinkRow = typeof affiliateLinks.$inferSelect;
export type AffiliateOfferRow = typeof affiliateOffers.$inferSelect;

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function generateRefSlug(length = 6): string {
  let result = '';
  while (result.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (result.length >= length) break;
      if (byte < 248) result += BASE62[byte % 62];
    }
  }
  return result;
}

export interface CreateAffiliateLinkInput {
  affiliateId: string;
  label?: string | null;
  lineAccountId?: string | null;
  offerId?: string | null;
}

export async function createAffiliateLink(input: CreateAffiliateLinkInput, slug: (len: number) => string = generateRefSlug): Promise<AffiliateLinkRow> {
  const id = crypto.randomUUID();
  const now = jstNow();
  for (let attempt = 1; ; attempt++) {
    try {
      const [row] = await db
        .insert(affiliateLinks)
        .values({
          id,
          affiliateId: input.affiliateId,
          refCode: slug(attempt <= 3 ? 6 : 8),
          label: input.label ?? null,
          lineAccountId: input.lineAccountId ?? null,
          offerId: input.offerId ?? null,
          isActive: 1,
          createdAt: now,
        })
        .returning();
      return row!;
    } catch (error) {
      const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
      if (/UNIQUE/i.test(message) && attempt < 10) continue;
      throw error;
    }
  }
}

export async function getAffiliateLinkByRefCode(refCode: string): Promise<AffiliateLinkRow | null> {
  const [row] = await db.select().from(affiliateLinks).where(eq(affiliateLinks.refCode, refCode)).limit(1);
  return row ?? null;
}

export async function incrementAffiliateLinkClick(refCode: string): Promise<void> {
  await db
    .update(affiliateLinks)
    .set({ clickCount: sql`${affiliateLinks.clickCount} + 1` })
    .where(eq(affiliateLinks.refCode, refCode));
}

export async function getAffiliateById(id: string): Promise<AffiliateRow | null> {
  const [row] = await db.select().from(affiliates).where(eq(affiliates.id, id)).limit(1);
  return row ?? null;
}

export async function getAffiliateByFriendId(friendId: string): Promise<AffiliateRow | null> {
  const [row] = await db.select().from(affiliates).where(eq(affiliates.friendId, friendId)).limit(1);
  return row ?? null;
}

export async function getAffiliateOfferById(id: string): Promise<AffiliateOfferRow | null> {
  const [row] = await db.select().from(affiliateOffers).where(eq(affiliateOffers.id, id)).limit(1);
  return row ?? null;
}
