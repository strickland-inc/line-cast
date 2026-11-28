import { engagementEvents, mileageEventQueue, mileageLedger, mileagePrograms, mileageRules, users } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { ensureDefaultMileageProgram } from '../../src/server/mileage/events';
import { call, cookieSession, createFriend, createLineAccount, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const ADMIN_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };

async function insertMileageRule(values: Partial<typeof mileageRules.$inferInsert> = {}) {
  await ensureDefaultMileageProgram();
  const [row] = await testDb()
    .insert(mileageRules)
    .values({
      id: crypto.randomUUID(),
      programId: 'default',
      name: 'rule',
      eventType: 'message_received',
      amount: 10,
      createdAt: '2026-01-01T00:00:00.000+09:00',
      updatedAt: '2026-01-01T00:00:00.000+09:00',
      ...values,
    })
    .returning();
  return row!;
}

describe('/api/mileage/rules', () => {
  it('GET は既定のプログラムを用意してルールを作成順に返す', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/mileage/rules', { bearer: staff.apiKey });
    expect(res.json()).toEqual({ success: true, data: [] });
    expect(await testDb().select().from(mileagePrograms)).toHaveLength(1);
    const rule = await insertMileageRule({ conditions: JSON.stringify({ dailyCapActions: 3 }) });
    const again = await call('GET', '/api/mileage/rules', { bearer: staff.apiKey });
    expect(again.json().data).toEqual([
      {
        id: rule.id,
        name: 'rule',
        eventType: 'message_received',
        source: null,
        amount: 10,
        initialStatus: 'available',
        conditions: { dailyCapActions: 3 },
        isActive: true,
        createdAt: rule.createdAt,
        updatedAt: rule.updatedAt,
      },
    ]);
    expect((await call('GET', '/api/mileage/rules')).status).toBe(401);
  });

  it('POST は owner・admin が 201 で作る。staff は 403', async () => {
    const admin = await createStaff({ role: 'admin' });
    const res = await call('POST', '/api/mileage/rules', {
      ...cookieSession(admin.apiKey),
      json: { name: ' form ', eventType: 'form_submitted', amount: 50, initialStatus: 'pending', conditions: { uniquePerSubject: true } },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ name: 'form', eventType: 'form_submitted', amount: 50, initialStatus: 'pending', conditions: { uniquePerSubject: true }, isActive: true });
    const staff = await createStaff({ role: 'staff' });
    const denied = await call('POST', '/api/mileage/rules', { bearer: staff.apiKey, json: { name: 'x', eventType: 'y', amount: 1 } });
    expect(denied.json()).toEqual(ADMIN_ONLY);
  });

  it('POST の amount が正の整数でなければ 400', async () => {
    for (const amount of [0, -1, 1.5, '3', undefined]) {
      const res = await call('POST', '/api/mileage/rules', { bearer: FAKE_ENV_KEY, json: { name: 'x', eventType: 'y', amount } });
      expect(res.status).toBe(400);
      expect(res.json().error).toBe('name, eventType and a positive integer amount are required');
    }
  });

  it('PUT は渡した項目だけ変える。amount の誤りは 400、無ければ 404', async () => {
    const rule = await insertMileageRule();
    const res = await call('PUT', `/api/mileage/rules/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { amount: 20, isActive: false, conditions: null } });
    expect(res.json().data).toMatchObject({ id: rule.id, amount: 20, isActive: false, conditions: {}, name: 'rule' });
    const bad = await call('PUT', `/api/mileage/rules/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { amount: 0 } });
    expect(bad.json()).toEqual({ success: false, error: 'amount must be a positive integer' });
    expect((await call('PUT', '/api/mileage/rules/nope', { bearer: FAKE_ENV_KEY, json: {} })).status).toBe(404);
    const staff = await createStaff();
    expect((await call('PUT', `/api/mileage/rules/${rule.id}`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
  });

  it('DELETE は消す。無ければ 404、staff は 403', async () => {
    const rule = await insertMileageRule();
    const staff = await createStaff();
    expect((await call('DELETE', `/api/mileage/rules/${rule.id}`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/mileage/rules/${rule.id}`, { bearer: FAKE_ENV_KEY })).json()).toEqual({ success: true, data: null });
    const missing = await call('DELETE', `/api/mileage/rules/${rule.id}`, { bearer: FAKE_ENV_KEY });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Not found' });
  });
});

describe('POST /api/mileage/events', () => {
  it('202 で行動を残してキューに積む。同じ sourceEventId は1行', async () => {
    const friend = await createFriend();
    const staff = await createStaff({ role: 'staff' });
    const body = { friendId: friend.id, eventType: 'x_liked', source: 'x', sourceEventId: 'e1', subjectKey: 's'.repeat(300), metadata: { a: 1 } };
    const res = await call('POST', '/api/mileage/events', { bearer: staff.apiKey, json: body });
    expect(res.status).toBe(202);
    const data = res.json().data;
    expect(data).toEqual({ eventId: expect.any(String), queued: true });
    const again = await call('POST', '/api/mileage/events', { bearer: staff.apiKey, json: body });
    expect(again.json().data.eventId).toBe(data.eventId);
    const [event] = await testDb().select().from(engagementEvents);
    expect(event).toMatchObject({ idempotencyKey: 'x:x_liked:e1', actorFriendId: friend.id });
    expect(JSON.parse(event!.metadata!)).toEqual({ a: 1, subjectKey: 's'.repeat(256) });
    expect(await testDb().select().from(mileageEventQueue).where(eq(mileageEventQueue.engagementEventId, data.eventId))).toHaveLength(1);
  });

  it('必須欠け・長すぎは 400、metadata が大きすぎれば 413、友だちが居なければ 404、未認証は 401', async () => {
    const friend = await createFriend();
    const base = { friendId: friend.id, eventType: 'e', source: 's', sourceEventId: 'id' };
    const missing = await call('POST', '/api/mileage/events', { bearer: FAKE_ENV_KEY, json: { ...base, source: '' } });
    expect(missing.json()).toEqual({ success: false, error: 'friendId, eventType, source and sourceEventId are required' });
    const long = await call('POST', '/api/mileage/events', { bearer: FAKE_ENV_KEY, json: { ...base, eventType: 'e'.repeat(101) } });
    expect(long.json()).toEqual({ success: false, error: 'one or more fields are too long' });
    const big = await call('POST', '/api/mileage/events', { bearer: FAKE_ENV_KEY, json: { ...base, metadata: { x: 'y'.repeat(5000) } } });
    expect(big.status).toBe(413);
    expect(big.json()).toEqual({ success: false, error: 'metadata_too_large' });
    const nf = await call('POST', '/api/mileage/events', { bearer: FAKE_ENV_KEY, json: { ...base, friendId: 'nope' } });
    expect(nf.status).toBe(404);
    expect(nf.json()).toEqual({ success: false, error: 'friend_not_found' });
    const notJson = await call('POST', '/api/mileage/events', { bearer: FAKE_ENV_KEY, body: '{', headers: { 'content-type': 'application/json' } });
    expect(notJson.status).toBe(400);
    expect((await call('POST', '/api/mileage/events', { json: base })).status).toBe(401);
  });
});

describe('POST /api/integrations/ig-harness/engagement', () => {
  it('202 で source=instagram の行動を残す', async () => {
    const friend = await createFriend();
    const staff = await createStaff();
    const res = await call('POST', '/api/integrations/ig-harness/engagement', {
      bearer: staff.apiKey,
      json: { friendId: friend.id, eventType: 'instagram_comment_created', sourceEventId: 'c1' },
    });
    expect(res.status).toBe(202);
    const [event] = await testDb().select().from(engagementEvents);
    expect(event).toMatchObject({ source: 'instagram', eventType: 'instagram_comment_created', idempotencyKey: 'instagram:instagram_comment_created:c1' });
  });

  it('誤りは snake_case のコード', async () => {
    const friend = await createFriend();
    const send = (json: unknown) => call('POST', '/api/integrations/ig-harness/engagement', { bearer: FAKE_ENV_KEY, json });
    const notJson = await call('POST', '/api/integrations/ig-harness/engagement', {
      bearer: FAKE_ENV_KEY,
      body: 'nope',
      headers: { 'content-type': 'application/json' },
    });
    expect([notJson.status, notJson.json().error]).toEqual([400, 'invalid_json']);
    const identity = await send({ friendId: friend.id, eventType: 'instagram_dm_received' });
    expect([identity.status, identity.json().error]).toEqual([422, 'invalid_identity']);
    const type = await send({ friendId: friend.id, eventType: 'other', sourceEventId: 'x' });
    expect([type.status, type.json().error]).toEqual([422, 'invalid_event_type']);
    const big = await send({ friendId: friend.id, eventType: 'instagram_dm_received', sourceEventId: 'x', metadata: { a: 'b'.repeat(5000) } });
    expect([big.status, big.json().error]).toEqual([413, 'metadata_too_large']);
    const nf = await send({ friendId: 'nope', eventType: 'instagram_dm_received', sourceEventId: 'x' });
    expect([nf.status, nf.json().error]).toEqual([404, 'friend_not_found']);
    expect((await call('POST', '/api/integrations/ig-harness/engagement', { json: {} })).status).toBe(401);
  });
});

describe('GET /api/mileage/overview', () => {
  it('user_id で束ねた会員と集計を返す', async () => {
    const a = await createLineAccount({ name: 'A' });
    const b = await createLineAccount({ name: 'B' });
    const userId = crypto.randomUUID();
    // users は factories に無いので直に入れる
    await testDb().insert(users).values({ id: userId, displayName: '太郎' });
    const f1 = await createFriend({ userId, lineAccountId: a.id });
    await createFriend({ userId, lineAccountId: b.id });
    const solo = await createFriend({ lineAccountId: a.id, displayName: '花子' });
    await ensureDefaultMileageProgram();
    await testDb().insert(mileageLedger).values({
      id: 'l1',
      programId: 'default',
      idempotencyKey: 'k1',
      entryType: 'grant',
      status: 'available',
      amount: 30,
      reason: 'test',
      beneficiaryFriendId: f1.id,
      source: 'line',
      occurredAt: '2026-01-01T00:00:00.000+09:00',
      createdAt: '2026-01-01T00:00:00.000+09:00',
    });
    const staff = await createStaff();
    const res = await call('GET', '/api/mileage/overview?limit=500', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.summary).toEqual({ totalMembers: 2, totalAvailable: 30, activeMembers30d: 0, totalActions: 0, queuedEvents: 0 });
    expect(data.pagination).toEqual({ total: 2, limit: 100, offset: 0 });
    expect(data.members[0]).toMatchObject({ identityKey: `user:${userId}`, displayName: '太郎', accountCount: 2, available: 30, lifetimeEarned: 30 });
    expect(data.members[0].accountNames.sort()).toEqual(['A', 'B']);
    expect(data.members[1]).toMatchObject({ identityKey: `friend:${solo.id}`, displayName: '花子', available: 0 });

    const searched = await call('GET', '/api/mileage/overview?search=花', { bearer: staff.apiKey });
    expect(searched.json().data.members.map((m: { displayName: string }) => m.displayName)).toEqual(['花子']);
    const scoped = await call('GET', `/api/mileage/overview?accountId=${b.id}`, { bearer: staff.apiKey });
    expect(scoped.json().data.summary.totalMembers).toBe(1);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/mileage/overview')).status).toBe(401);
  });
});
