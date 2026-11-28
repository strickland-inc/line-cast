import { affiliateLinks, affiliateOffers, affiliates, conversionEvents, conversionPoints, mileageLedger, refTracking } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { ensureDefaultMileageProgram } from '../../src/server/mileage';
import { jstNow } from '../../src/server/time';
import { call, createFriend, createStaff, lineApi, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';

let admin: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  admin = await createStaff({ role: 'admin' });
  member = await createStaff({ role: 'staff' });
});

async function insertPoint(value = 3000) {
  const [row] = await testDb().insert(conversionPoints).values({ id: crypto.randomUUID(), name: 'Buy', eventType: 'purchase', value }).returning();
  return row!;
}

/** アフィリエイター（友だちつき）、案件つきのリンク、そのリンクから来た友だち */
async function attributedFriend() {
  await ensureDefaultMileageProgram();
  const owner = await createFriend({ displayName: 'Affiliator' });
  const [aff] = await testDb()
    .insert(affiliates)
    .values({ id: crypto.randomUUID(), name: 'A', code: 'AFFCODE1', friendId: owner.id })
    .returning();
  const [offer] = await testDb()
    .insert(affiliateOffers)
    .values({ id: crypto.randomUUID(), name: '案件X', rewardAmount: 12345, rewardMiles: 50, createdAt: jstNow() })
    .returning();
  await testDb().insert(affiliateLinks).values({ id: crypto.randomUUID(), affiliateId: aff!.id, refCode: 'REFX01', offerId: offer!.id, createdAt: jstNow() });
  const friend = await createFriend();
  await testDb().insert(refTracking).values({ id: crypto.randomUUID(), refCode: 'REFX01', friendId: friend.id, createdAt: jstNow() });
  return { aff: aff!, owner, friend };
}

describe('/api/conversions/points', () => {
  it('作成・一覧・削除', async () => {
    const created = await call('POST', '/api/conversions/points', { bearer: member.apiKey, json: { name: 'Buy', eventType: 'purchase', value: 100 } });
    expect(created.status).toBe(201);
    const point = created.json().data;
    expect(point).toMatchObject({ name: 'Buy', eventType: 'purchase', value: 100 });
    expect((await call('GET', '/api/conversions/points', { bearer: member.apiKey })).json().data).toHaveLength(1);
    expect((await call('DELETE', `/api/conversions/points/${point.id}`, { bearer: member.apiKey })).json()).toEqual({ success: true, data: null });
    expect((await call('DELETE', '/api/conversions/points/missing', { bearer: member.apiKey })).status).toBe(200);
  });

  it('必須の欠けは 400、未認証は 401', async () => {
    expect((await call('POST', '/api/conversions/points', { bearer: member.apiKey, json: { name: 'x' } })).json()).toEqual({
      success: false,
      error: 'name and eventType are required',
    });
    expect((await call('GET', '/api/conversions/points')).status).toBe(401);
  });
});

describe('POST /api/conversions/track', () => {
  it('帰属しない CV は approval_status なし', async () => {
    const point = await insertPoint();
    const friend = await createFriend();
    const res = await call('POST', '/api/conversions/track', {
      bearer: member.apiKey,
      json: { conversionPointId: point.id, friendId: friend.id, affiliateCode: 'X', metadata: { a: 1 } },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ conversionPointId: point.id, friendId: friend.id, affiliateCode: 'X', metadata: '{"a":1}' });
    const [row] = await testDb().select().from(conversionEvents);
    expect(row).toMatchObject({ affiliateId: null, approvalStatus: null });
  });

  it('ref_tracking から last-touch で帰属し pending にする。自己クリックは除く', async () => {
    const point = await insertPoint();
    const { aff, owner, friend } = await attributedFriend();
    await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: point.id, friendId: friend.id } });
    const [row] = await testDb().select().from(conversionEvents).where(eq(conversionEvents.friendId, friend.id));
    expect(row).toMatchObject({ affiliateId: aff.id, attributedRefCode: 'REFX01', approvalStatus: 'pending' });

    await testDb().insert(refTracking).values({ id: crypto.randomUUID(), refCode: 'REFX01', friendId: owner.id, createdAt: jstNow() });
    await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: point.id, friendId: owner.id } });
    const [self] = await testDb().select().from(conversionEvents).where(eq(conversionEvents.friendId, owner.id));
    expect(self!.affiliateId).toBeNull();
  });

  it('必須の欠けは 400、無い友だちと CV ポイントは 404', async () => {
    expect((await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { friendId: 'x' } })).json().error).toBe(
      'conversionPointId and friendId are required',
    );
    const point = await insertPoint();
    expect((await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: point.id, friendId: 'none' } })).status).toBe(404);
    expect((await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: 'none', friendId: 'none' } })).json().error).toBe(
      'Conversion point not found',
    );
  });
});

describe('GET /api/conversions/events・report', () => {
  it('絞り込みと集計。CV の無いポイントの金額は 0', async () => {
    const point = await insertPoint(1000);
    const empty = await insertPoint(999);
    const friend = await createFriend();
    for (let i = 0; i < 3; i++) {
      await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: point.id, friendId: friend.id } });
    }
    const events = await call('GET', `/api/conversions/events?conversionPointId=${point.id}&limit=2`, { bearer: member.apiKey });
    expect(events.json().data).toHaveLength(2);
    const report = await call('GET', '/api/conversions/report', { bearer: member.apiKey });
    const byId = new Map(report.json().data.map((r: { conversionPointId: string }) => [r.conversionPointId, r]));
    expect(byId.get(point.id)).toMatchObject({ totalCount: 3, totalValue: 3000 });
    expect(byId.get(empty.id)).toMatchObject({ totalCount: 0, totalValue: 0 });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/conversions/events')).status).toBe(401);
    expect((await call('GET', '/api/conversions/report')).status).toBe(401);
  });
});

describe('承認', () => {
  async function pendingEvent() {
    const point = await insertPoint();
    const ctx = await attributedFriend();
    const res = await call('POST', '/api/conversions/track', { bearer: member.apiKey, json: { conversionPointId: point.id, friendId: ctx.friend.id } });
    return { ...ctx, eventId: res.json().data.id as string };
  }

  it('GET /api/conversions/approvals は帰属した CV を状態で絞る', async () => {
    const { eventId, aff } = await pendingEvent();
    const res = await call('GET', '/api/conversions/approvals', { bearer: member.apiKey });
    expect(res.json().data).toEqual([
      expect.objectContaining({ eventId, affiliateId: aff.id, offerName: '案件X', approvalStatus: 'pending', duplicateFlag: false }),
    ]);
    expect((await call('GET', '/api/conversions/approvals?status=approved', { bearer: member.apiKey })).json().data).toEqual([]);
    expect((await call('GET', '/api/conversions/approvals?status=bad', { bearer: member.apiKey })).status).toBe(400);
  });

  it('承認するとマイルを付け、本人へ通知する。同じ状態の再送は通知しない', async () => {
    const { eventId, owner } = await pendingEvent();
    const res = await call('PATCH', `/api/conversions/events/${eventId}/approval`, { bearer: admin.apiKey, json: { status: 'approved' } });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { id: eventId, approvalStatus: 'approved' } });
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.json().to).toBe(owner.lineUserId);
    expect(pushes[0]!.json().messages[0].text).toContain('確定報酬: ¥12,345');
    const ledger = await testDb().select().from(mileageLedger);
    expect(ledger).toEqual([expect.objectContaining({ beneficiaryFriendId: owner.id, amount: 50, entryType: 'grant' })]);

    await call('PATCH', `/api/conversions/events/${eventId}/approval`, { bearer: admin.apiKey, json: { status: 'approved' } });
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
    expect(await testDb().select().from(mileageLedger)).toHaveLength(1);

    await call('PATCH', `/api/conversions/events/${eventId}/approval`, { bearer: admin.apiKey, json: { status: 'rejected' } });
    const after = await testDb().select().from(mileageLedger);
    expect(after.map((r) => r.amount).sort()).toEqual([-50, 50]);
  });

  it('staff の役割は 403、入力の誤りは 400、帰属していない CV は 404、未認証は 401', async () => {
    const { eventId } = await pendingEvent();
    const forbidden = await call('PATCH', `/api/conversions/events/${eventId}/approval`, { bearer: member.apiKey, json: { status: 'approved' } });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json().error).toBe('この操作にはowner権限が必要です');
    expect((await call('PATCH', `/api/conversions/events/${eventId}/approval`, { bearer: admin.apiKey, json: { status: 'x' } })).json().error).toBe(
      'status must be approved or rejected',
    );
    expect((await call('PATCH', '/api/conversions/events/none/approval', { bearer: admin.apiKey, json: { status: 'approved' } })).json().error).toBe(
      'Attributed conversion event not found',
    );
    expect((await call('PATCH', `/api/conversions/events/${eventId}/approval`, { json: { status: 'approved' } })).status).toBe(401);
  });
});
