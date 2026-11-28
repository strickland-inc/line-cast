import { friendScores, friends, scoringRules } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import scoringHandler from '../../src/server/events/handlers/scoring';
import { call, createFriend, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const ADMIN_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };

async function insertRule(values: Partial<typeof scoringRules.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(scoringRules)
    .values({ id: crypto.randomUUID(), name: 'rule', eventType: 'message_received', scoreValue: 5, ...values })
    .returning();
  return row!;
}

describe('/api/scoring-rules', () => {
  it('POST は 201 で {id,name,eventType,scoreValue}', async () => {
    const res = await call('POST', '/api/scoring-rules', { bearer: FAKE_ENV_KEY, json: { name: 'msg', eventType: 'message_received', scoreValue: 3 } });
    expect(res.status).toBe(201);
    expect(res.json().data).toEqual({ id: expect.any(String), name: 'msg', eventType: 'message_received', scoreValue: 3 });
  });

  it('POST の必須欠けは 400、staff は 403、未認証は 401', async () => {
    const bad = await call('POST', '/api/scoring-rules', { bearer: FAKE_ENV_KEY, json: { name: 'msg', eventType: 'x' } });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'name, eventType, scoreValue are required' });
    const staff = await createStaff();
    expect((await call('POST', '/api/scoring-rules', { bearer: staff.apiKey, json: {} })).json()).toEqual(ADMIN_ONLY);
    expect((await call('POST', '/api/scoring-rules', { json: {} })).status).toBe(401);
  });

  it('GET 一覧は updatedAt つき、1件は updatedAt なし。無ければ 404', async () => {
    const rule = await insertRule({ isActive: 0 });
    const staff = await createStaff();
    const list = await call('GET', '/api/scoring-rules', { bearer: staff.apiKey });
    expect(list.json().data).toEqual([
      { id: rule.id, name: 'rule', eventType: 'message_received', scoreValue: 5, isActive: false, createdAt: rule.createdAt, updatedAt: rule.updatedAt },
    ]);
    const one = await call('GET', `/api/scoring-rules/${rule.id}`, { bearer: staff.apiKey });
    expect(one.json().data).toEqual({ id: rule.id, name: 'rule', eventType: 'message_received', scoreValue: 5, isActive: false, createdAt: rule.createdAt });
    const missing = await call('GET', '/api/scoring-rules/nope', { bearer: staff.apiKey });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Not found' });
    expect((await call('GET', '/api/scoring-rules')).status).toBe(401);
  });

  it('PUT は渡した項目だけ変える。無ければ 404。型の誤りは 400', async () => {
    const rule = await insertRule();
    const res = await call('PUT', `/api/scoring-rules/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { scoreValue: 9, isActive: false } });
    expect(res.json().data).toEqual({ id: rule.id, name: 'rule', eventType: 'message_received', scoreValue: 9, isActive: false });
    expect((await call('PUT', '/api/scoring-rules/nope', { bearer: FAKE_ENV_KEY, json: {} })).status).toBe(404);
    expect((await call('PUT', `/api/scoring-rules/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { scoreValue: 'x' } })).status).toBe(400);
    const staff = await createStaff({ role: 'staff' });
    expect((await call('PUT', `/api/scoring-rules/${rule.id}`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
  });

  it('DELETE は消し、無くても 200。staff は 403', async () => {
    const rule = await insertRule();
    const staff = await createStaff();
    expect((await call('DELETE', `/api/scoring-rules/${rule.id}`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/scoring-rules/${rule.id}`, { bearer: FAKE_ENV_KEY })).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(scoringRules)).toHaveLength(0);
    expect((await call('DELETE', '/api/scoring-rules/nope', { bearer: FAKE_ENV_KEY })).status).toBe(200);
  });
});

describe('/api/friends/:id/score', () => {
  it('POST は 201 で足し、GET は今のスコアと履歴を新しい順に返す', async () => {
    const friend = await createFriend();
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/friends/${friend.id}/score`, { bearer: staff.apiKey, json: { scoreChange: 7, reason: 'manual' } });
    expect(res.status).toBe(201);
    expect(res.json().data).toEqual({ friendId: friend.id, currentScore: 7 });
    const got = await call('GET', `/api/friends/${friend.id}/score`, { bearer: staff.apiKey });
    expect(got.json().data).toEqual({
      friendId: friend.id,
      currentScore: 7,
      history: [{ id: expect.any(String), scoringRuleId: null, scoreChange: 7, reason: 'manual', createdAt: expect.any(String) }],
    });
  });

  it('GET は友だちが居なくても 200 で 0', async () => {
    const res = await call('GET', '/api/friends/nope/score', { bearer: FAKE_ENV_KEY });
    expect(res.json().data).toEqual({ friendId: 'nope', currentScore: 0, history: [] });
  });

  it('POST は scoreChange が無ければ 400、友だちが居なければ 404、未認証は 401', async () => {
    const friend = await createFriend();
    const bad = await call('POST', `/api/friends/${friend.id}/score`, { bearer: FAKE_ENV_KEY, json: {} });
    expect(bad.json()).toEqual({ success: false, error: 'scoreChange is required' });
    const missing = await call('POST', '/api/friends/nope/score', { bearer: FAKE_ENV_KEY, json: { scoreChange: 1 } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Friend not found' });
    expect((await call('POST', `/api/friends/${friend.id}/score`, { json: { scoreChange: 1 } })).status).toBe(401);
  });
});

describe('イベントバスのスコアリング（第1段）', () => {
  it('種類の合う有効なルールをすべて足す', async () => {
    const friend = await createFriend();
    await insertRule({ scoreValue: 5 });
    await insertRule({ scoreValue: 2 });
    await insertRule({ scoreValue: 100, isActive: 0 });
    await insertRule({ scoreValue: 100, eventType: 'friend_add' });
    expect(scoringHandler.stage).toBe(1);
    await scoringHandler.handle({ type: 'message_received', friendId: friend.id, lineAccountId: null, eventData: {} });
    const [row] = await testDb().select().from(friends).where(eq(friends.id, friend.id));
    expect(row!.score).toBe(7);
    expect(await testDb().select().from(friendScores)).toHaveLength(2);
  });

  it('friendId が無ければ何もしない', async () => {
    await insertRule();
    await scoringHandler.handle({ type: 'message_received', friendId: null, lineAccountId: null, eventData: {} });
    expect(await testDb().select().from(friendScores)).toHaveLength(0);
  });
});
