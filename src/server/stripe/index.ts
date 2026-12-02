import { stripeEvents, tags } from '@schema';
import { db, desc, eq } from 'void/db';
import { env } from 'void/env';
import { fireEvent } from '../events/bus';
import { applyScoring, getFriendById } from '../friends';
import { ApiError } from '../http';
import { awardActivityMileage } from '../mileage';
import { addTagToFriend } from '../tags';
import { jstNow } from '../time';
import { hmacSha256Hex, safeEqual } from '../webhooks';

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;
export const STRIPE_EVENTS_DEFAULT_LIMIT = 100;
export const STRIPE_EVENTS_MAX_LIMIT = 1000;

export type StripeEventRow = typeof stripeEvents.$inferSelect;

export function serializeStripeEvent(row: StripeEventRow) {
  let metadata: unknown = null;
  if (row.metadata) {
    try {
      metadata = JSON.parse(row.metadata);
    } catch {
      metadata = null;
    }
  }
  return {
    id: row.id,
    stripeEventId: row.stripeEventId,
    eventType: row.eventType,
    friendId: row.friendId,
    amount: row.amount,
    currency: row.currency,
    metadata,
    processedAt: row.processedAt,
  };
}

export async function listStripeEvents(opts: { friendId?: string; eventType?: string; limit: number }) {
  const where = opts.friendId
    ? eq(stripeEvents.friendId, opts.friendId)
    : opts.eventType
      ? eq(stripeEvents.eventType, opts.eventType)
      : undefined;
  const rows = await db.select().from(stripeEvents).where(where).orderBy(desc(stripeEvents.processedAt)).limit(opts.limit);
  return rows.map(serializeStripeEvent);
}

export async function verifyStripeSignature(input: {
  secret: string;
  rawBody: string;
  header: string | undefined;
  nowSeconds?: number;
}): Promise<boolean> {
  if (!input.header) return false;
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of input.header.split(',')) {
    const [key, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (key === 't') timestamp = value;
    else if (key === 'v1' && value) signatures.push(value.toLowerCase());
  }
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || signatures.length === 0) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > STRIPE_SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = await hmacSha256Hex(input.secret, `${timestamp}.${input.rawBody}`);
  let matched = false;
  for (const signature of signatures) matched = safeEqual(signature, expected) || matched;
  return matched;
}

interface StripeEventBody {
  id: string;
  type: string;
  data: {
    object: {
      id?: string;
      amount?: number;
      currency?: string;
      metadata?: Record<string, string>;
    };
  };
}

function parseStripeEvent(rawBody: string): StripeEventBody {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
  const event = body as Partial<StripeEventBody> | null;
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string' || !event.data?.object) {
    throw new ApiError(400, 'Invalid Stripe event');
  }
  return event as StripeEventBody;
}

async function tagIdByName(name: string): Promise<string | null> {
  const [row] = await db.select({ id: tags.id }).from(tags).where(eq(tags.name, name)).limit(1);
  return row?.id ?? null;
}

export type StripeWebhookResult =
  | { alreadyProcessed: true }
  | { alreadyProcessed: false; event: { id: string; stripeEventId: string; eventType: string; processedAt: string } };

export async function handleStripeWebhook(rawBody: string, signatureHeader: string | undefined): Promise<StripeWebhookResult> {
  const secret = env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || !(await verifyStripeSignature({ secret, rawBody, header: signatureHeader }))) {
    throw new ApiError(401, 'Stripe signature verification failed');
  }
  const body = parseStripeEvent(rawBody);
  const obj = body.data.object;
  const requestedFriendId = obj.metadata?.line_friend_id ?? null;
  const friend = requestedFriendId ? await getFriendById(requestedFriendId) : null;
  const friendId = friend?.id ?? null;

  const processedAt = jstNow();
  const [row] = await db
    .insert(stripeEvents)
    .values({
      id: crypto.randomUUID(),
      stripeEventId: body.id,
      eventType: body.type,
      friendId,
      amount: typeof obj.amount === 'number' ? obj.amount : null,
      currency: typeof obj.currency === 'string' ? obj.currency : null,
      metadata: JSON.stringify(obj.metadata ?? {}),
      processedAt,
    })
    .onConflictDoNothing({ target: stripeEvents.stripeEventId })
    .returning();
  if (!row) return { alreadyProcessed: true };

  try {
    if (friendId) await runSideEffects(body, friendId, row.processedAt);
  } catch (error) {
    await db.delete(stripeEvents).where(eq(stripeEvents.id, row.id));
    throw error;
  }
  return {
    alreadyProcessed: false,
    event: { id: row.id, stripeEventId: row.stripeEventId, eventType: row.eventType, processedAt: row.processedAt },
  };
}

async function runSideEffects(body: StripeEventBody, friendId: string, processedAt: string): Promise<void> {
  const obj = body.data.object;
  if (body.type === 'payment_intent.succeeded') {
    await applyScoring(friendId, 'purchase');
    const productId = obj.metadata?.product_id;
    if (productId) {
      const tagId = await tagIdByName(`purchased_${productId}`);
      if (tagId) await addTagToFriend(friendId, tagId);
    }
    await awardActivityMileage({
      eventType: 'purchase_completed',
      source: 'stripe',
      sourceEventId: body.id,
      friendId,
      subjectKey: productId || 'first_purchase',
      metadata: {
        stripeEventId: body.id,
        paymentIntentId: obj.id ?? null,
        productId: productId ?? null,
        amount: obj.amount ?? null,
        currency: obj.currency ?? null,
      },
      occurredAt: processedAt,
    });
    await fireEvent({
      type: 'cv_fire',
      friendId,
      lineAccountId: null,
      eventData: { type: 'purchase', amount: obj.amount, stripeEventId: body.id },
    });
  }
  if (body.type === 'customer.subscription.deleted') {
    const tagId = await tagIdByName('subscription_cancelled');
    if (tagId) await addTagToFriend(friendId, tagId);
  }
}
