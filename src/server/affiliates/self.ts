// アフィリエイター本人の LIFF API。
// 認証は LINE ログインのアクセストークンだけ。affiliate_id はクライアントから受けず、確かめた友だちから引く。
// 応答は `{ success, data }` で包まない（line-harness-oss の LIFF が読む形）。失敗だけ `{ success:false, error }`。
import { affiliateLinks } from '@schema';
import { count, db, eq } from 'void/db';
import { env } from 'void/env';
import { resolveLinkBaseUrl } from '../accounts';
import { getFriendByLineUserId, type FriendRow } from '../friends';
import { ApiError } from '../http';
import { verifyLineAccessToken } from '../liff';
import { insertAffiliate, listAffiliateLinks } from './affiliates';
import { createAffiliateLink, generateRefSlug, getAffiliateByFriendId, type AffiliateLinkRow, type AffiliateRow } from './links';
import { enrollAffiliateInOffer, getActiveAffiliateOffer, listAffiliateOffers, loadOfferNames } from './offers';
import { getAffiliateLinkStats, type AffiliateLinkStat } from './report';

/** 1人が自分で発行できるリンクの数 */
export const MAX_SELF_LINKS = 20;

/**
 * トークンを確かめ、友だちを引く。トークンが無ければ 400、通らなければ 401、友だちが居なければ 404。
 * friends は line_user_id だけで引く（アカウントで絞らない）。
 */
export async function resolveFriendFromLineToken(token: string | null | undefined): Promise<FriendRow> {
  if (!token) throw new ApiError(400, 'lineAccessToken is required');
  const verified = await verifyLineAccessToken(token);
  if (!verified) throw new ApiError(401, 'Invalid LINE access token');
  const friend = await getFriendByLineUserId(verified.lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  return friend;
}

export async function requireSelfAffiliate(friend: FriendRow): Promise<AffiliateRow> {
  const affiliate = await getAffiliateByFriendId(friend.id);
  if (!affiliate) throw new ApiError(404, 'Not registered as an affiliate');
  return affiliate;
}

export function serializeSelfAffiliate(a: AffiliateRow) {
  return { id: a.id, name: a.name, code: a.code, commissionRate: a.commissionRate, isActive: Boolean(a.isActive), friendId: a.friendId };
}

export function serializeSelfLink(link: AffiliateLinkRow, baseUrl: string, stats?: Map<string, AffiliateLinkStat>, offerNames?: Map<string, string>) {
  const s = stats?.get(link.refCode);
  return {
    refCode: link.refCode,
    label: link.label,
    url: `${baseUrl}/${link.refCode}`,
    clickCount: link.clickCount,
    friendAdds: s?.friendAdds ?? 0,
    conversions: s?.conversions ?? 0,
    conversionsPending: s?.conversionsPending ?? 0,
    conversionsApproved: s?.conversionsApproved ?? 0,
    offerId: link.offerId ?? null,
    offerName: link.offerId ? (offerNames?.get(link.offerId) ?? null) : null,
  };
}

async function affiliateWithLinks(affiliate: AffiliateRow) {
  const [links, baseUrl, stats, offerNames] = await Promise.all([
    listAffiliateLinks(affiliate.id),
    resolveLinkBaseUrl(env.WORKER_URL),
    getAffiliateLinkStats(affiliate.id),
    loadOfferNames(),
  ]);
  return { affiliate: serializeSelfAffiliate(affiliate), links: links.map((l) => serializeSelfLink(l, baseUrl, stats, offerNames)) };
}

/** 自分で登録する。既に登録済みならその内容を返す。初回は汎用リンクを1本発行する */
export async function registerSelfAffiliate(friend: FriendRow) {
  const existing = await getAffiliateByFriendId(friend.id);
  if (existing) return affiliateWithLinks(existing);
  let affiliate: AffiliateRow;
  try {
    affiliate = await insertAffiliate({ name: friend.displayName || 'Affiliate', code: generateRefSlug(), friendId: friend.id });
  } catch (error) {
    // 同時に2回登録された。friend_id の UNIQUE で負けた側は勝った側を返す
    const raced = await getAffiliateByFriendId(friend.id);
    if (!raced) throw error;
    return affiliateWithLinks(raced);
  }
  const first = await createAffiliateLink({ affiliateId: affiliate.id });
  const baseUrl = await resolveLinkBaseUrl(env.WORKER_URL);
  return { affiliate: serializeSelfAffiliate(affiliate), links: [serializeSelfLink(first, baseUrl)] };
}

export async function getSelfAffiliate(friend: FriendRow) {
  return affiliateWithLinks(await requireSelfAffiliate(friend));
}

/** リンクを足す。offerId があれば、有効で参加済みの案件に限る */
export async function issueSelfLink(friend: FriendRow, input: { label?: unknown; offerId?: unknown }) {
  const affiliate = await requireSelfAffiliate(friend);
  const [row] = await db.select({ n: count() }).from(affiliateLinks).where(eq(affiliateLinks.affiliateId, affiliate.id));
  if ((row?.n ?? 0) >= MAX_SELF_LINKS) throw new ApiError(400, `Link limit reached (max ${MAX_SELF_LINKS})`);

  const offerId = typeof input.offerId === 'string' && input.offerId ? input.offerId : null;
  let lineAccountId: string | null = null;
  if (offerId) {
    const offer = await getActiveAffiliateOffer(offerId);
    if (!offer) throw new ApiError(404, 'Offer not found');
    const links = await listAffiliateLinks(affiliate.id);
    if (!links.some((l) => l.offerId === offerId)) throw new ApiError(400, '先に案件に参加してください');
    lineAccountId = offer.lineAccountId ?? null;
  }
  const link = await createAffiliateLink({
    affiliateId: affiliate.id,
    label: typeof input.label === 'string' ? input.label : null,
    offerId,
    lineAccountId,
  });
  const baseUrl = await resolveLinkBaseUrl(env.WORKER_URL);
  return { link: serializeSelfLink(link, baseUrl, undefined, offerId ? await loadOfferNames() : undefined) };
}

/** 有効な案件と参加状況。参加済みなら、いちばん古い案件用リンクを返す */
export async function listSelfOffers(friend: FriendRow) {
  const affiliate = await requireSelfAffiliate(friend);
  const [offers, links, baseUrl] = await Promise.all([
    listAffiliateOffers({ activeOnly: true }),
    listAffiliateLinks(affiliate.id),
    resolveLinkBaseUrl(env.WORKER_URL),
  ]);
  const byOffer = new Map<string, AffiliateLinkRow>();
  // links は新しい順。後ろから入れて、いちばん古いものを残す
  for (const link of [...links].reverse()) if (link.offerId && !byOffer.has(link.offerId)) byOffer.set(link.offerId, link);
  return {
    offers: offers.map((o) => {
      const link = byOffer.get(o.id);
      return {
        id: o.id,
        name: o.name,
        description: o.description,
        rewardAmount: o.rewardAmount,
        rewardMiles: o.rewardMiles ?? 0,
        enrolled: Boolean(link),
        refCode: link ? link.refCode : null,
        url: link ? `${baseUrl}/${link.refCode}` : null,
      };
    }),
  };
}

/** 案件に参加する。無効か無い案件は 404。20 本の上限は見ない */
export async function enrollSelfInOffer(friend: FriendRow, offerId: string) {
  const affiliate = await requireSelfAffiliate(friend);
  const offer = await getActiveAffiliateOffer(offerId);
  if (!offer) throw new ApiError(404, 'Offer not found');
  const link = await enrollAffiliateInOffer(affiliate.id, offer);
  const baseUrl = await resolveLinkBaseUrl(env.WORKER_URL);
  return { offerId: offer.id, link: serializeSelfLink(link, baseUrl, undefined, new Map([[offer.id, offer.name]])) };
}
