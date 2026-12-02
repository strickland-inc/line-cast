import { friends, refTracking, tags } from '@schema';
import { and, db, eq, isNull, sql } from 'void/db';
import { env } from 'void/env';
import { getActiveEntryRouteByRefCode, getTrackedLinkById, isReservedRef } from '../acquisition';
import { getAffiliateById, getAffiliateLinkByRefCode, getAffiliateOfferById } from '../affiliates/links';
import { notifyAffiliateFriendAdd } from '../affiliates/notify';
import { getFriendById, mergeFriendMetadata, parseMetadata } from '../friends';
import { awardActivityMileage } from '../mileage';
import { enrollFriendInScenario, pushImmediateFirstStep } from '../scenarios';
import { addTagToFriend, attachTagAndFireSideEffects } from '../tags';
import { jstNow } from '../time';

export type Defer = (task: Promise<unknown>) => void;

export function workerUrl(): string | undefined {
  return env.WORKER_URL?.trim() || undefined;
}

export function isXHarnessRef(ref: string): boolean {
  return ref.startsWith('xh:');
}

export interface RefTrackingInput {
  refCode: string;
  friendId: string;
  entryRouteId: string | null;
  fbclid?: string | null;
  gclid?: string | null;
  twclid?: string | null;
  ttclid?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export async function recordRefTracking(input: RefTrackingInput): Promise<void> {
  const now = jstNow();
  await db.insert(refTracking).values({
    id: crypto.randomUUID(),
    refCode: input.refCode,
    friendId: input.friendId,
    entryRouteId: input.entryRouteId,
    sourceUrl: null,
    fbclid: input.fbclid || null,
    gclid: input.gclid || null,
    twclid: input.twclid || null,
    ttclid: input.ttclid || null,
    utmSource: input.utmSource || null,
    utmMedium: input.utmMedium || null,
    utmCampaign: input.utmCampaign || null,
    userAgent: input.userAgent || null,
    ipAddress: input.ipAddress || null,
    createdAt: now,
  });
  await db.update(friends).set({ lastRefCode: input.refCode, lastRefAt: now }).where(eq(friends.id, input.friendId));
}

export async function setFriendRefCodeIfNull(friendId: string, ref: string): Promise<void> {
  if (!ref || isXHarnessRef(ref)) return;
  await db.update(friends).set({ refCode: ref }).where(and(eq(friends.id, friendId), isNull(friends.refCode)));
}

export async function applyRefAttribution(
  ref: string,
  friend: { id: string },
  lineUserId: string,
  options: { accountChannelId?: string | null; isNewFriend?: boolean } = {},
): Promise<void> {
  if (!ref || isXHarnessRef(ref) || isReservedRef(ref)) return;

  const route = await getActiveEntryRouteByRefCode(ref);
  let tagId = route?.tagId ?? null;
  let scenarioId = route?.scenarioId ?? null;

  if (!route) {
    const link = await getTrackedLinkById(ref);
    if (link?.isActive) {
      tagId = link.tagId;
      scenarioId = link.scenarioId;
    } else {
      const affiliateLink = await getAffiliateLinkByRefCode(ref);
      if (affiliateLink) {
        const offer = affiliateLink.offerId ? await getAffiliateOfferById(affiliateLink.offerId) : null;
        if (options.isNewFriend) {
          try {
            const affiliate = await getAffiliateById(affiliateLink.affiliateId);
            if (affiliate && affiliate.friendId !== friend.id) await notifyAffiliateFriendAdd(affiliate.id, offer?.name ?? null);
          } catch (error) {
            console.error('Affiliate friend-add notify failed (non-blocking):', error);
          }
        }
        if (offer?.isActive) {
          tagId = offer.tagId;
          scenarioId = offer.scenarioId;
        }
      }
    }
  }

  const push = { workerUrl: workerUrl(), accountChannelId: options.accountChannelId ?? null };
  if (tagId) {
    try {
      await attachTagAndFireSideEffects(friend.id, tagId, { push });
    } catch (error) {
      console.error('Ref tag attribution error:', error);
    }
  }
  if (scenarioId) {
    try {
      await pushImmediateFirstStep(friend.id, scenarioId, push, { mode: 'every-click', targetLineUserId: lineUserId });
    } catch (error) {
      console.error('Ref scenario enrollment error:', error);
    }
  }
}

export async function linkIgIgsid(friendId: string, igsid: string, defer: Defer): Promise<boolean> {
  if (!igsid) return true;
  let linked = false;
  try {
    await db
      .update(friends)
      .set({ igIgsid: igsid })
      .where(and(eq(friends.id, friendId), sql`(${friends.igIgsid} IS NULL OR ${friends.igIgsid} = ${igsid})`));
    const [row] = await db.select({ igIgsid: friends.igIgsid }).from(friends).where(eq(friends.id, friendId)).limit(1);
    linked = row?.igIgsid === igsid;
  } catch (error) {
    console.error('Failed to write friends.ig_igsid:', error);
    return false;
  }
  if (!linked) {
    console.warn(`Skipping IG Harness notify: friend ${friendId} is already linked to a different IGSID`);
    return false;
  }

  await awardActivityMileage({
    eventType: 'instagram_line_returned',
    source: 'instagram',
    sourceEventId: `${friendId}:${igsid}`,
    friendId,
    subjectKey: igsid,
    metadata: { igsid },
  });

  const base = env.IG_HARNESS_URL?.trim();
  const secret = env.IG_HARNESS_LINK_SECRET;
  if (base && secret) {
    defer(
      fetch(`${base.replace(/\/$/, '')}/api/followers/link-line`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LINE-HARNESS-LINK-SECRET': secret },
        body: JSON.stringify({ igsid, line_friend_uuid: friendId }),
      })
        .then(async (res) => {
          if (!res.ok) console.error('IG Harness link-line failed:', res.status, await res.text().catch(() => ''));
        })
        .catch((error: unknown) => console.error('IG Harness link-line error:', error)),
    );
  }
  return true;
}

export async function saveIgAccountMeta(friendId: string, igAccountId: string, igAccountUsername: string): Promise<void> {
  if (!igAccountId && !igAccountUsername) return;
  try {
    const friend = await getFriendById(friendId);
    if (!friend) return;
    const meta = parseMetadata(friend.metadata);
    if (meta.ig_account_id || meta.ig_account_username) return;
    if (igAccountId) meta.ig_account_id = igAccountId;
    if (igAccountUsername) meta.ig_account_username = igAccountUsername.replace(/^@/, '');
    await db
      .update(friends)
      .set({ metadata: JSON.stringify(meta) })
      .where(
        and(
          eq(friends.id, friendId),
          sql`json_extract(${friends.metadata}, '$.ig_account_id') IS NULL`,
          sql`json_extract(${friends.metadata}, '$.ig_account_username') IS NULL`,
        ),
      );
  } catch (error) {
    console.error('Failed to save IG account metadata:', error);
  }
}

export async function linkInstagram(friendId: string, input: { ig?: string; iga?: string; igan?: string }, defer: Defer): Promise<void> {
  if (await linkIgIgsid(friendId, input.ig ?? '', defer)) await saveIgAccountMeta(friendId, input.iga ?? '', input.igan ?? '');
}

interface XHarnessTokenResult {
  xUsername: string | null;
  tag: string | null;
  scenarioId: string | null;
}

async function resolveXHarnessToken(token: string): Promise<XHarnessTokenResult | null> {
  const base = env.X_HARNESS_URL?.trim();
  if (!base) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/tokens/${encodeURIComponent(token)}/resolve`, {
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { success?: boolean; data?: Partial<XHarnessTokenResult> };
    if (!body.success || !body.data) return null;
    return { xUsername: body.data.xUsername ?? null, tag: body.data.tag ?? null, scenarioId: body.data.scenarioId ?? null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function applyXHarnessRef(friendId: string, ref: string): Promise<void> {
  if (!isXHarnessRef(ref)) return;
  try {
    const result = await resolveXHarnessToken(ref.slice(3));
    if (!result) return;
    if (result.xUsername) await mergeFriendMetadata(friendId, { x_username: result.xUsername });
    if (result.tag) {
      try {
        let [tag] = await db.select({ id: tags.id }).from(tags).where(eq(tags.name, result.tag)).limit(1);
        if (!tag) {
          [tag] = await db.insert(tags).values({ id: crypto.randomUUID(), name: result.tag, createdAt: jstNow() }).returning({ id: tags.id });
        }
        if (tag) await addTagToFriend(friendId, tag.id);
      } catch (error) {
        console.error(`X Harness: failed to add tag "${result.tag}":`, error);
      }
    }
    if (result.scenarioId) {
      try {
        await enrollFriendInScenario(friendId, result.scenarioId);
      } catch (error) {
        console.error('X Harness: failed to enroll in scenario:', error);
      }
    }
  } catch (error) {
    console.error('X Harness token resolution error (non-blocking):', error);
  }
}
