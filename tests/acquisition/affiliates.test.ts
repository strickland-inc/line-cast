import { affiliateClicks, affiliateLinks, affiliateOffers, affiliates, conversionEvents, conversionPoints, refTracking } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createStaff, setEnv, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';
import { ensureDefaultMileageProgram } from '../../src/server/mileage';

let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
  setEnv({ WORKER_URL: 'https://worker.test' });
});

async function insertAffiliate(values: Partial<typeof affiliates.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(affiliates)
    .values({ id: crypto.randomUUID(), name: 'Aff', code: `C${Math.random().toString(36).slice(2, 10)}`, createdAt: '2026-11-01T00:00:00.000+09:00', ...values })
    .returning();
  return row!;
}

async function insertLink(affiliateId: string, values: Partial<typeof affiliateLinks.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(affiliateLinks)
    .values({ id: crypto.randomUUID(), affiliateId, refCode: `R${Math.random().toString(36).slice(2, 8)}`, createdAt: '2026-11-01T00:00:00.000+09:00', ...values })
    .returning();
  return row!;
}

describe('GET /api/affiliates', () => {
  it('一覧を camelCase で返す', async () => {
    const a = await insertAffiliate({ name: 'Taro', commissionRate: 0.1 });
    const res = await call('GET', '/api/affiliates', { bearer: member.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual([
      { id: a.id, name: 'Taro', code: a.code, commissionRate: 0.1, isActive: true, createdAt: a.createdAt, friendId: null },
    ]);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/affiliates')).status).toBe(401);
  });
});

describe('POST /api/affiliates', () => {
  it('旧来の形（code あり）は link を付けずに 201', async () => {
    const res = await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { name: 'Legacy', code: 'ABCD1234' } });
    expect(res.status).toBe(201);
    const body = res.json();
    expect(body.data).toMatchObject({ name: 'Legacy', code: 'ABCD1234', commissionRate: 0 });
    expect(body).not.toHaveProperty('link');
  });

  it('friendId で作ると表示名を name にし、初回リンクを data の外に返す', async () => {
    const friend = await createFriend({ displayName: 'Hanako' });
    const res = await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { friendId: friend.id } });
    expect(res.status).toBe(201);
    const body = res.json();
    expect(body.data).toMatchObject({ name: 'Hanako', friendId: friend.id });
    expect(body.link.url).toBe(`https://worker.test/r/${body.link.refCode}`);
    const again = await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { friendId: friend.id } });
    expect(again.status).toBe(409);
    expect(again.json().error).toBe('この友だちは既にアフィリエイターです');
  });

  it('入力の誤りは 400、使われているコードは 409、無い友だちは 404', async () => {
    expect((await call('POST', '/api/affiliates', { bearer: member.apiKey, json: {} })).json()).toEqual({
      success: false,
      error: 'name, code, or friendId is required',
    });
    const short = await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { name: 'x', code: 'ab' } });
    expect(short.status).toBe(400);
    await insertAffiliate({ code: 'TAKEN1' });
    expect((await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { name: 'x', code: 'TAKEN1' } })).status).toBe(409);
    expect((await call('POST', '/api/affiliates', { bearer: member.apiKey, json: { friendId: 'nope' } })).status).toBe(404);
  });
});

describe('/api/affiliates/:id', () => {
  it('GET・PUT・DELETE', async () => {
    const a = await insertAffiliate();
    expect((await call('GET', `/api/affiliates/${a.id}`, { bearer: member.apiKey })).json().data.id).toBe(a.id);
    const put = await call('PUT', `/api/affiliates/${a.id}`, { bearer: member.apiKey, json: { name: 'New', isActive: false } });
    expect(put.json().data).toMatchObject({ name: 'New', isActive: false });
    await insertLink(a.id);
    const del = await call('DELETE', `/api/affiliates/${a.id}`, { bearer: member.apiKey });
    expect(del.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(affiliates)).toHaveLength(0);
    expect((await call('DELETE', '/api/affiliates/missing', { bearer: member.apiKey })).status).toBe(200);
  });

  it('無い id は 404、型の違う入力は 400', async () => {
    expect((await call('GET', '/api/affiliates/missing', { bearer: member.apiKey })).json().error).toBe('Affiliate not found');
    expect((await call('PUT', '/api/affiliates/missing', { bearer: member.apiKey, json: {} })).status).toBe(404);
    const a = await insertAffiliate();
    expect((await call('PUT', `/api/affiliates/${a.id}`, { bearer: member.apiKey, json: { isActive: 'yes' } })).status).toBe(400);
  });

  it('未認証は 401', async () => {
    expect((await call('PUT', '/api/affiliates/x', { json: {} })).status).toBe(401);
  });
});

describe('POST /api/affiliates/click（公開）', () => {
  it('コードが合えばクリックと IP を記録して 201', async () => {
    const a = await insertAffiliate({ code: 'CLICK1' });
    const res = await call('POST', '/api/affiliates/click', { json: { code: 'CLICK1', url: 'https://lp.test' }, headers: { 'cf-connecting-ip': '1.2.3.4' } });
    expect(res.status).toBe(201);
    expect(res.json()).toEqual({ success: true, data: null });
    const [click] = await testDb().select().from(affiliateClicks).where(eq(affiliateClicks.affiliateId, a.id));
    expect(click).toMatchObject({ url: 'https://lp.test', ipAddress: '1.2.3.4' });
  });

  it('code が無ければ 400、合わなければ 404', async () => {
    expect((await call('POST', '/api/affiliates/click', { json: {} })).json()).toEqual({ success: false, error: 'code is required' });
    expect((await call('POST', '/api/affiliates/click', { json: { code: 'none' } })).status).toBe(404);
  });
});

describe('レポートと行動', () => {
  async function scenario() {
    await ensureDefaultMileageProgram();
    const a = await insertAffiliate({ commissionRate: 0.5 });
    const [offer] = await testDb()
      .insert(affiliateOffers)
      .values({ id: crypto.randomUUID(), name: 'Offer', rewardAmount: 1000, createdAt: '2026-11-01T00:00:00.000+09:00' })
      .returning();
    const link = await insertLink(a.id, { offerId: offer!.id, clickCount: 3 });
    const friend = await createFriend({ createdAt: '2026-11-10T12:00:00.000+09:00' });
    await testDb().insert(refTracking).values({ id: crypto.randomUUID(), refCode: link.refCode, friendId: friend.id, createdAt: '2026-11-10T11:00:00.000+09:00' });
    const [point] = await testDb().insert(conversionPoints).values({ id: crypto.randomUUID(), name: 'Buy', eventType: 'purchase', value: 5000 }).returning();
    await testDb().insert(conversionEvents).values({
      id: crypto.randomUUID(),
      conversionPointId: point!.id,
      friendId: friend.id,
      affiliateId: a.id,
      attributedRefCode: link.refCode,
      approvalStatus: 'approved',
      createdAt: '2026-11-11T00:00:00.000+09:00',
    });
    return { a, friend, link };
  }

  it('GET /api/affiliates/:id/report は v2 の集計を返す', async () => {
    const { a } = await scenario();
    const res = await call('GET', `/api/affiliates/${a.id}/report`, { bearer: member.apiKey });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({
      clicks: 1,
      linkClicks: 3,
      friendAdds: 1,
      conversions: 1,
      conversionsApproved: 1,
      revenue: 5000,
      estimatedCommission: 2500,
      confirmedReward: 1000,
      duplicateFlags: [],
    });
    expect((await call('GET', '/api/affiliates/missing/report', { bearer: member.apiKey })).status).toBe(404);
  });

  it('GET /api/affiliates/:id/journeys と /api/friends/:id/journey', async () => {
    const { a, friend, link } = await scenario();
    const res = await call('GET', `/api/affiliates/${a.id}/journeys?limit=1`, { bearer: member.apiKey });
    expect(res.json()).toMatchObject({ success: true, data: [{ friendId: friend.id, refCode: link.refCode, touchCount: 1, conversionCount: 1 }], nextCursor: null });
    const journey = await call('GET', `/api/friends/${friend.id}/journey`, { bearer: member.apiKey });
    expect(journey.json().data.events.map((e: { type: string }) => e.type)).toEqual(['touch', 'friend_add', 'conversion']);
    expect((await call('GET', '/api/affiliates/missing/journeys', { bearer: member.apiKey })).status).toBe(404);
  });

  it('GET /api/affiliates/:id/links は snake_case と offer_name', async () => {
    const { a, link } = await scenario();
    const res = await call('GET', `/api/affiliates/${a.id}/links`, { bearer: member.apiKey });
    expect(res.json().data[0]).toMatchObject({ ref_code: link.refCode, offer_name: 'Offer', click_count: 3 });
    expect((await call('GET', '/api/affiliates/missing/links', { bearer: member.apiKey })).status).toBe(404);
  });

  it('GET /api/affiliates-report は全員の旧版', async () => {
    const { a } = await scenario();
    const res = await call('GET', '/api/affiliates-report', { bearer: member.apiKey });
    expect(res.json().data).toEqual([
      expect.objectContaining({ affiliateId: a.id, totalClicks: 1, totalConversions: 1, totalRevenue: 5000, linkCount: 1, friendAdds: 1 }),
    ]);
    expect((await call('GET', '/api/affiliates-report')).status).toBe(401);
  });
});
