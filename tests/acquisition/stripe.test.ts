import { friendTags, stripeEvents, tags } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { verifyStripeSignature } from '../../src/server/stripe';
import { hmacSha256Hex } from '../../src/server/webhooks';
import { call, createFriend, createStaff, setEnv, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';

const FIXTURE_STRIPE_SIGNING = 'whsec_test_secret';
let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
  setEnv({ STRIPE_WEBHOOK_SECRET: FIXTURE_STRIPE_SIGNING });
});

async function stripeHeader(body: string, timestamp = Math.floor(Date.now() / 1000), secret = FIXTURE_STRIPE_SIGNING) {
  return `t=${timestamp},v1=${await hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

function paymentEvent(id: string, friendId: string | undefined, productId = 'p1') {
  return JSON.stringify({
    id,
    type: 'payment_intent.succeeded',
    data: { object: { id: 'pi_1', amount: 3000, currency: 'jpy', metadata: { ...(friendId ? { line_friend_id: friendId } : {}), product_id: productId } } },
  });
}

async function post(body: string, header?: string) {
  return call('POST', '/api/integrations/stripe/webhook', {
    body,
    headers: { 'content-type': 'application/json', ...(header ? { 'Stripe-Signature': header } : {}) },
  });
}

describe('POST /api/integrations/stripe/webhook', () => {
  it('署名が合えば記録し、購入タグを付け、同じ event id の再送は Already processed', async () => {
    const friend = await createFriend();
    const [tag] = await testDb().insert(tags).values({ id: crypto.randomUUID(), name: 'purchased_p1' }).returning();
    const body = paymentEvent('evt_1', friend.id);

    const res = await post(body, await stripeHeader(body));
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ stripeEventId: 'evt_1', eventType: 'payment_intent.succeeded' });
    const [row] = await testDb().select().from(stripeEvents);
    expect(row).toMatchObject({ friendId: friend.id, amount: 3000, currency: 'jpy' });
    const attached = await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id));
    expect(attached.map((t) => t.tagId)).toEqual([tag!.id]);

    const again = await post(body, await stripeHeader(body));
    expect(again.json()).toEqual({ success: true, data: { message: 'Already processed' } });
  });

  it('secret が無ければ 401', async () => {
    setEnv({ STRIPE_WEBHOOK_SECRET: undefined });
    const body = paymentEvent('evt_2', undefined);
    const res = await post(body, await stripeHeader(body));
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ success: false, error: 'Stripe signature verification failed' });
    expect(await testDb().select().from(stripeEvents)).toHaveLength(0);
  });

  it('署名が違うか、無いか、5分より古ければ 401', async () => {
    const body = paymentEvent('evt_3', undefined);
    expect((await post(body, await stripeHeader(body, undefined, 'other'))).status).toBe(401);
    expect((await post(body)).status).toBe(401);
    expect((await post(body, await stripeHeader(body, Math.floor(Date.now() / 1000) - 301))).status).toBe(401);
  });

  it('壊れた本文は 400', async () => {
    const body = '{"id":1}';
    const res = await post(body, await stripeHeader(body));
    expect(res.status).toBe(400);
  });

  it('居ない友だちの id なら友だちなしで記録し、副作用は起こさない', async () => {
    const body = paymentEvent('evt_4', 'missing-friend');
    const res = await post(body, await stripeHeader(body));
    expect(res.status).toBe(200);
    const [row] = await testDb().select().from(stripeEvents);
    expect(row!.friendId).toBeNull();
  });

  it('解約で subscription_cancelled を付ける', async () => {
    const friend = await createFriend();
    const [tag] = await testDb().insert(tags).values({ id: crypto.randomUUID(), name: 'subscription_cancelled' }).returning();
    const body = JSON.stringify({ id: 'evt_5', type: 'customer.subscription.deleted', data: { object: { id: 'sub', metadata: { line_friend_id: friend.id } } } });
    await post(body, await stripeHeader(body));
    const attached = await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id));
    expect(attached.map((t) => t.tagId)).toEqual([tag!.id]);
  });
});

describe('verifyStripeSignature', () => {
  it('v1 が複数あれば、どれか1つが合えば通す。未来に5分より先も拒む', async () => {
    const now = 1_800_000_000;
    const good = await hmacSha256Hex(FIXTURE_STRIPE_SIGNING, `${now}.body`);
    expect(await verifyStripeSignature({ secret: FIXTURE_STRIPE_SIGNING, rawBody: 'body', header: `t=${now},v1=deadbeef,v1=${good}`, nowSeconds: now })).toBe(true);
    expect(await verifyStripeSignature({ secret: FIXTURE_STRIPE_SIGNING, rawBody: 'body', header: `t=${now},v1=${good}`, nowSeconds: now - 301 })).toBe(false);
  });
});

describe('GET /api/integrations/stripe/events', () => {
  it('一覧を返し、friendId で絞る。未認証は 401', async () => {
    const friend = await createFriend();
    await testDb()
      .insert(stripeEvents)
      .values([
        { id: 'a', stripeEventId: 'evt_a', eventType: 'x', friendId: friend.id, metadata: '{"k":"v"}', processedAt: '2026-11-02' },
        { id: 'b', stripeEventId: 'evt_b', eventType: 'y', processedAt: '2026-11-01' },
      ]);
    const all = await call('GET', '/api/integrations/stripe/events', { bearer: member.apiKey });
    expect(all.json().data.map((e: { id: string }) => e.id)).toEqual(['a', 'b']);
    expect(all.json().data[0]).toEqual({
      id: 'a',
      stripeEventId: 'evt_a',
      eventType: 'x',
      friendId: friend.id,
      amount: null,
      currency: null,
      metadata: { k: 'v' },
      processedAt: '2026-11-02',
    });
    const filtered = await call('GET', `/api/integrations/stripe/events?friendId=${friend.id}&eventType=y`, { bearer: member.apiKey });
    expect(filtered.json().data.map((e: { id: string }) => e.id)).toEqual(['a']);
    expect((await call('GET', '/api/integrations/stripe/events')).status).toBe(401);
  });
});
