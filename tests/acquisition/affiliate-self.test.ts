import { affiliateLinks, affiliateOffers, mileageLedger, mileageRules } from '@schema';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { verifyCrossAccountToken } from '../../src/server/liff';
import { ensureDefaultMileageProgram } from '../../src/server/mileage';
import { jstNow } from '../../src/server/time';
import { call, createFriend, createLineAccount, lineApi, setEnv, testDb } from '../helpers';
import type { FriendRow } from '../helpers/factories';

const FIXTURE_LINE_ACCESS = 'line-access-token';
let friend: FriendRow;

beforeEach(async () => {
  setEnv({ WORKER_URL: 'https://worker.test' });
  friend = await createFriend({ displayName: 'Self' });
  lineApi.on('GET', '/oauth2/v2.1/verify', (req) =>
    new URL(req.url).searchParams.get('access_token') === FIXTURE_LINE_ACCESS
      ? { json: { client_id: '1000000000', scope: 'profile', expires_in: 100 } }
      : { status: 400, json: { error: 'invalid_request' } },
  );
  lineApi.on('GET', '/v2/profile', { json: { userId: friend.lineUserId, displayName: 'Self' } });
});

async function insertOffer(values: Partial<typeof affiliateOffers.$inferInsert> = {}) {
  await ensureDefaultMileageProgram();
  const [row] = await testDb()
    .insert(affiliateOffers)
    .values({ id: crypto.randomUUID(), name: 'Offer', rewardAmount: 100, createdAt: jstNow(), ...values })
    .returning();
  return row!;
}

describe('LIFF のアクセストークンの検査', () => {
  it('無ければ 400、通らなければ 401、別のチャネルのトークンは 401、友だちが居なければ 404', async () => {
    expect((await call('GET', '/api/liff/affiliate/me')).json()).toEqual({ success: false, error: 'lineAccessToken is required' });
    expect((await call('GET', '/api/liff/affiliate/me?lineAccessToken=bad')).json()).toEqual({ success: false, error: 'Invalid LINE access token' });

    lineApi.on('GET', '/oauth2/v2.1/verify', { json: { client_id: '999', scope: 'profile', expires_in: 1 } });
    expect((await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } })).status).toBe(401);

    lineApi.on('GET', '/oauth2/v2.1/verify', { json: { client_id: '1000000000', scope: 'profile', expires_in: 1 } });
    lineApi.on('GET', '/v2/profile', { json: { userId: 'Unobody', displayName: 'x' } });
    expect((await call('GET', `/api/liff/affiliate/me?lineAccessToken=${FIXTURE_LINE_ACCESS}`)).json()).toEqual({ success: false, error: 'Friend not found' });
  });
});

describe('POST /api/liff/affiliate/register と GET /me', () => {
  it('初回はリンクを1本発行し、2回目は同じ内容を返す（data で包まない）', async () => {
    const first = await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    expect(first.status).toBe(200);
    const body = first.json();
    expect(body).not.toHaveProperty('success');
    expect(body.affiliate).toMatchObject({ name: 'Self', friendId: friend.id, isActive: true });
    expect(body.links).toHaveLength(1);
    expect(body.links[0]).toMatchObject({ url: `https://worker.test/r/${body.links[0].refCode}`, friendAdds: 0, offerId: null });

    const again = await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    expect(again.json().affiliate.id).toBe(body.affiliate.id);
    expect(again.json().links).toHaveLength(1);

    const me = await call('GET', `/api/liff/affiliate/me?lineAccessToken=${FIXTURE_LINE_ACCESS}`);
    expect(me.json().affiliate.id).toBe(body.affiliate.id);
  });

  it('未登録の /me は 404', async () => {
    expect((await call('GET', `/api/liff/affiliate/me?lineAccessToken=${FIXTURE_LINE_ACCESS}`)).json().error).toBe('Not registered as an affiliate');
  });
});

describe('POST /api/liff/affiliate/links', () => {
  it('汎用リンクを足す。20 本で止める', async () => {
    const reg = (await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } })).json();
    const res = await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS, label: 'X' } });
    expect(res.json().link).toMatchObject({ label: 'X', offerId: null });
    for (let i = 0; i < 18; i++) {
      await testDb().insert(affiliateLinks).values({ id: crypto.randomUUID(), affiliateId: reg.affiliate.id, refCode: `FILL${i}`, createdAt: jstNow() });
    }
    const over = await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    expect(over.status).toBe(400);
    expect(over.json().error).toBe('Link limit reached (max 20)');
  });

  it('案件用は参加済みの有効な案件だけ', async () => {
    await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    const offer = await insertOffer();
    expect((await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS, offerId: offer.id } })).json().error).toBe('先に案件に参加してください');
    expect((await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS, offerId: 'none' } })).status).toBe(404);
  });

  it('未登録は 404', async () => {
    expect((await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } })).status).toBe(404);
  });
});

describe('案件', () => {
  it('GET /offers と POST /offers/:id/enroll（何度呼んでも同じリンク）', async () => {
    await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    const offer = await insertOffer({ lineAccountId: (await createLineAccount()).id });
    await insertOffer({ isActive: 0, name: 'Hidden' });

    const before = await call('GET', `/api/liff/affiliate/offers?lineAccessToken=${FIXTURE_LINE_ACCESS}`);
    expect(before.json()).toEqual({ offers: [expect.objectContaining({ id: offer.id, enrolled: false, refCode: null, url: null })] });

    const enroll = await call('POST', `/api/liff/affiliate/offers/${offer.id}/enroll`, { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    expect(enroll.json()).toMatchObject({ offerId: offer.id, link: { offerId: offer.id, offerName: 'Offer', label: 'Offer' } });
    const again = await call('POST', `/api/liff/affiliate/offers/${offer.id}/enroll`, { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    expect(again.json().link.refCode).toBe(enroll.json().link.refCode);

    const after = await call('GET', `/api/liff/affiliate/offers?lineAccessToken=${FIXTURE_LINE_ACCESS}`);
    expect(after.json().offers[0]).toMatchObject({ enrolled: true, refCode: enroll.json().link.refCode });

    const extra = await call('POST', '/api/liff/affiliate/links', { json: { lineAccessToken: FIXTURE_LINE_ACCESS, offerId: offer.id } });
    expect(extra.json().link).toMatchObject({ offerId: offer.id, offerName: 'Offer' });
  });

  it('無効な案件の参加は 404、未登録の一覧は 404、トークンなしは 400', async () => {
    await call('POST', '/api/liff/affiliate/register', { json: { lineAccessToken: FIXTURE_LINE_ACCESS } });
    const hidden = await insertOffer({ isActive: 0 });
    expect((await call('POST', `/api/liff/affiliate/offers/${hidden.id}/enroll`, { json: { lineAccessToken: FIXTURE_LINE_ACCESS } })).json().error).toBe('Offer not found');
    expect((await call('POST', `/api/liff/affiliate/offers/${hidden.id}/enroll`, { json: {} })).status).toBe(400);
    lineApi.on('GET', '/v2/profile', { json: { userId: (await createFriend()).lineUserId, displayName: 'other' } });
    expect((await call('GET', `/api/liff/affiliate/offers?lineAccessToken=${FIXTURE_LINE_ACCESS}`)).status).toBe(404);
  });
});

describe('GET /api/liff/mileage/me', () => {
  it('残高・履歴・機会を success と同じ階層に返し、未追加のアカウントの URL に crossAccountToken を付ける', async () => {
    await ensureDefaultMileageProgram();
    const account = await createLineAccount({ name: 'Second', liffId: '2000000000-abc' });
    await testDb().update((await import('@schema')).friends).set({ userId: 'user-1' });
    const now = jstNow();
    await testDb().insert(mileageRules).values({
      id: 'r1',
      programId: 'default',
      name: 'friend',
      eventType: 'friend_registered',
      amount: 30,
      createdAt: now,
      updatedAt: now,
    });
    await testDb().insert(mileageLedger).values({
      id: crypto.randomUUID(),
      programId: 'default',
      beneficiaryFriendId: friend.id,
      entryType: 'grant',
      status: 'available',
      amount: 40,
      reason: 'test',
      source: 'line',
      idempotencyKey: 'k1',
      occurredAt: now,
      createdAt: now,
    });

    const res = await call('GET', `/api/liff/mileage/me?lineAccessToken=${FIXTURE_LINE_ACCESS}&limit=500`);
    expect(res.status).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body).not.toHaveProperty('data');
    expect(body.mileage).toMatchObject({ programId: 'default', available: 40, lifetimeEarned: 40 });
    expect(body.history).toHaveLength(1);
    expect(body.insights).toMatchObject({ rewardedActions: 1 });
    const opportunity = body.opportunities.find((o: { id: string }) => o.id === `friend-add:${account.id}`);
    expect(opportunity).toMatchObject({ type: 'friend_add', completed: false, rewardMiles: 30 });
    const token = new URL(opportunity.url).searchParams.get('crossAccountToken');
    expect(await verifyCrossAccountToken(token!)).toEqual({ userId: 'user-1', targetAccountId: account.id });
  });

  it('トークンが通らなければ 401', async () => {
    expect((await call('GET', '/api/liff/mileage/me?lineAccessToken=bad')).status).toBe(401);
  });
});
