import { friendScenarios, messagesLog, scenarioSteps, scenarios, templates } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createLineAccount, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const ROLE_ERROR = { success: false, error: 'この操作にはowner権限が必要です' };
const UNAUTHORIZED = { success: false, error: 'Unauthorized' };
const owner = { bearer: FAKE_ENV_KEY };

async function seedScenario(values: Partial<typeof scenarios.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(scenarios)
    .values({ id: crypto.randomUUID(), name: 'S', triggerType: 'manual', ...values })
    .returning();
  return row!;
}

async function seedStep(scenarioId: string, values: Partial<typeof scenarioSteps.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(scenarioSteps)
    .values({ id: crypto.randomUUID(), scenarioId, stepOrder: 1, delayMinutes: 0, messageType: 'text', messageContent: 'hi', ...values })
    .returning();
  return row!;
}

describe('GET /api/scenarios', () => {
  it('新しい順にステップ数つきで返し、lineAccountId ではそのアカウントと共通の行だけ', async () => {
    const acc = await createLineAccount();
    const other = await createLineAccount();
    const shared = await seedScenario({ name: 'shared', createdAt: '2026-01-01T00:00:00.000' });
    const mine = await seedScenario({ name: 'mine', lineAccountId: acc.id, createdAt: '2026-01-02T00:00:00.000' });
    await seedScenario({ name: 'other', lineAccountId: other.id, createdAt: '2026-01-03T00:00:00.000' });
    await seedStep(mine.id);
    await seedStep(mine.id, { stepOrder: 2 });

    const all = await call('GET', '/api/scenarios', owner);
    expect(all.status).toBe(200);
    expect(all.json().data.map((s: { name: string }) => s.name)).toEqual(['other', 'mine', 'shared']);

    const res = await call('GET', `/api/scenarios?lineAccountId=${acc.id}`, owner);
    const data = res.json().data;
    expect(data.map((s: { id: string }) => s.id)).toEqual([mine.id, shared.id]);
    expect(data[0]).toMatchObject({ name: 'mine', lineAccountId: acc.id, isActive: true, deliveryMode: 'relative', stepCount: 2 });
    expect(data[1].stepCount).toBe(0);
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/scenarios');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('POST /api/scenarios', () => {
  it('201 で作り、保存した lineAccountId と isActive を返す', async () => {
    const acc = await createLineAccount();
    const res = await call('POST', '/api/scenarios', {
      ...owner,
      json: { name: '新規', triggerType: 'friend_add', lineAccountId: acc.id, deliveryMode: 'elapsed', isActive: false },
    });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ name: '新規', triggerType: 'friend_add', lineAccountId: acc.id, isActive: false, deliveryMode: 'elapsed' });
    const [row] = await testDb().select().from(scenarios).where(eq(scenarios.id, data.id));
    expect(row).toMatchObject({ lineAccountId: acc.id, isActive: 0, deliveryMode: 'elapsed' });
  });

  it('入力の誤りは 400', async () => {
    expect((await call('POST', '/api/scenarios', { ...owner, json: { name: 'x' } })).json()).toEqual({
      success: false,
      error: 'name and triggerType are required',
    });
    const mode = await call('POST', '/api/scenarios', { ...owner, json: { name: 'x', triggerType: 'manual', deliveryMode: 'weekly' } });
    expect(mode.status).toBe(400);
    expect(mode.json().error).toBe('invalid deliveryMode');
    const trig = await call('POST', '/api/scenarios', { ...owner, json: { name: 'x', triggerType: 'nope' } });
    expect(trig.status).toBe(400);
    const broken = await call('POST', '/api/scenarios', { ...owner, body: '{', headers: { 'content-type': 'application/json' } });
    expect(broken.status).toBe(400);
  });

  it('staff は 403、admin は作れる、未認証は 401', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', '/api/scenarios', { bearer: staff.apiKey, json: { name: 'x', triggerType: 'manual' } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(ROLE_ERROR);
    const admin = await createStaff({ role: 'admin' });
    const created = await call('POST', '/api/scenarios', { ...cookieSession(admin.apiKey), json: { name: 'x', triggerType: 'manual' } });
    expect(created.status).toBe(201);
    expect((await call('POST', '/api/scenarios', { json: { name: 'x', triggerType: 'manual' } })).status).toBe(401);
  });
});

describe('/api/scenarios/:id', () => {
  it('GET はステップつき、無ければ 404', async () => {
    const s = await seedScenario();
    await seedStep(s.id, { stepOrder: 2, messageContent: 'second' });
    await seedStep(s.id, { stepOrder: 1, messageContent: 'first' });
    const res = await call('GET', `/api/scenarios/${s.id}`, owner);
    expect(res.json().data.steps.map((st: { messageContent: string }) => st.messageContent)).toEqual(['first', 'second']);
    expect(res.json().data.steps[0]).toMatchObject({ scenarioId: s.id, stepOrder: 1, conditionType: null, templateId: null });
    const missing = await call('GET', '/api/scenarios/nope', owner);
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Scenario not found' });
  });

  it('PUT は名前と有効を変え、deliveryMode は 400、無ければ 404', async () => {
    const s = await seedScenario();
    const res = await call('PUT', `/api/scenarios/${s.id}`, { ...owner, json: { name: '改名', isActive: false } });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ name: '改名', isActive: false });
    const mode = await call('PUT', `/api/scenarios/${s.id}`, { ...owner, json: { deliveryMode: 'elapsed' } });
    expect(mode.json()).toEqual({ success: false, error: 'deliveryMode cannot be changed after creation' });
    expect((await call('PUT', '/api/scenarios/nope', { ...owner, json: { name: 'x' } })).status).toBe(404);
  });

  it('DELETE は消し、無くても 200。staff は 403', async () => {
    const s = await seedScenario();
    const staff = await createStaff({ role: 'staff' });
    expect((await call('DELETE', `/api/scenarios/${s.id}`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/scenarios/${s.id}`, owner)).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(scenarios)).toHaveLength(0);
    expect((await call('DELETE', '/api/scenarios/nope', owner)).status).toBe(200);
  });
});

describe('POST /api/scenarios/:id/steps', () => {
  it('201 でステップを足す（relative）', async () => {
    const s = await seedScenario();
    const res = await call('POST', `/api/scenarios/${s.id}/steps`, {
      ...owner,
      json: { stepOrder: 1, delayMinutes: 30, messageType: 'text', messageContent: 'こんにちは', conditionType: 'tag_exists', conditionValue: 't1' },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ stepOrder: 1, delayMinutes: 30, conditionType: 'tag_exists', conditionValue: 't1' });
  });

  it('方式ごとの日時、条件、参照を検査する', async () => {
    const rel = await seedScenario();
    const ela = await seedScenario({ deliveryMode: 'elapsed' });
    const abs = await seedScenario({ deliveryMode: 'absolute_time' });
    const post = (id: string, json: Record<string, unknown>) =>
      call('POST', `/api/scenarios/${id}/steps`, { ...owner, json: { stepOrder: 1, messageType: 'text', messageContent: 'x', ...json } });

    expect((await post(rel.id, { offsetDays: 1 })).json().error).toBe('relative mode: only delayMinutes is allowed');
    expect((await post(rel.id, {})).json().error).toBe('relative mode: delayMinutes (>=0) is required');
    expect((await post(ela.id, { offsetDays: 1, offsetMinutes: 1440 })).json().error).toBe('elapsed mode: offsetMinutes (0..1439) is required');
    expect((await post(ela.id, { offsetDays: 1, offsetMinutes: 60 })).status).toBe(201);
    expect((await post(abs.id, { offsetDays: 0, deliveryTime: '25:00' })).json().error).toBe('absolute_time mode: deliveryTime must match HH:MM');
    expect((await post(abs.id, { offsetDays: 0, deliveryTime: '09:30' })).status).toBe(201);
    expect((await post(rel.id, { delayMinutes: 0, conditionType: 'bogus', conditionValue: 'x' })).json().error).toMatch(/^Unsupported conditionType/);
    expect((await post(rel.id, { delayMinutes: 0, conditionType: 'metadata_equals', conditionValue: '{"key":1}' })).status).toBe(400);
    expect((await post(rel.id, { delayMinutes: 0, templateId: 'nope' })).json().error).toBe('templateId not found');
    expect((await post(rel.id, { delayMinutes: 0, onReachTagId: 'nope' })).json().error).toBe('onReachTagId not found');
    expect((await post(rel.id, { delayMinutes: 0, messageType: 'carousel' })).status).toBe(400);
    const missing = await call('POST', `/api/scenarios/${rel.id}/steps`, { ...owner, json: { stepOrder: 1 } });
    expect(missing.json()).toEqual({ success: false, error: 'stepOrder, messageType, and messageContent are required' });
    expect((await post('nope', { delayMinutes: 0 })).status).toBe(404);
    // 同じ stepOrder は 409（UNIQUE の誤りを 500 にしない）
    await post(rel.id, { delayMinutes: 0 });
    expect((await post(rel.id, { delayMinutes: 0 })).status).toBe(409);
  });

  it('staff は 403', async () => {
    const s = await seedScenario();
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/scenarios/${s.id}/steps`, {
      bearer: staff.apiKey,
      json: { stepOrder: 1, delayMinutes: 0, messageType: 'text', messageContent: 'x' },
    });
    expect(res.status).toBe(403);
  });
});

describe('PUT・DELETE /api/scenarios/:id/steps/:stepId', () => {
  it('触った項目だけ既存と合わせて検査し、テンプレートの本文で上書きする', async () => {
    const s = await seedScenario({ deliveryMode: 'elapsed' });
    const step = await seedStep(s.id, { offsetDays: 1, offsetMinutes: 0 });
    const ok = await call('PUT', `/api/scenarios/${s.id}/steps/${step.id}`, { ...owner, json: { offsetMinutes: 90 } });
    expect(ok.status).toBe(200);
    expect(ok.json().data).toMatchObject({ offsetDays: 1, offsetMinutes: 90 });

    const bad = await call('PUT', `/api/scenarios/${s.id}/steps/${step.id}`, { ...owner, json: { delayMinutes: 5 } });
    expect(bad.json().error).toBe('elapsed mode: only offsetDays + offsetMinutes are allowed');

    const [tpl] = await testDb()
      .insert(templates)
      .values({ id: crypto.randomUUID(), name: 'tpl', messageType: 'carousel', messageContent: '{"type":"carousel","contents":[]}' })
      .returning();
    const withTpl = await call('PUT', `/api/scenarios/${s.id}/steps/${step.id}`, {
      ...owner,
      json: { templateId: tpl!.id, messageType: 'text', messageContent: 'stale' },
    });
    expect(withTpl.json().data).toMatchObject({ templateId: tpl!.id, messageType: 'flex', messageContent: tpl!.messageContent });
  });

  it('別のシナリオのステップは変えも消しもしない', async () => {
    const a = await seedScenario();
    const b = await seedScenario();
    const stepOfB = await seedStep(b.id, { messageContent: 'b' });
    const put = await call('PUT', `/api/scenarios/${a.id}/steps/${stepOfB.id}`, { ...owner, json: { messageContent: 'hacked' } });
    expect(put.status).toBe(404);
    expect(put.json()).toEqual({ success: false, error: 'Step not found' });
    expect((await call('DELETE', `/api/scenarios/${a.id}/steps/${stepOfB.id}`, owner)).status).toBe(200);
    const [row] = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.id, stepOfB.id));
    expect(row!.messageContent).toBe('b');
    expect((await call('DELETE', `/api/scenarios/${b.id}/steps/${stepOfB.id}`, owner)).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(scenarioSteps)).toHaveLength(0);
  });

  it('条件の不正は 400、staff は 403、未認証は 401', async () => {
    const s = await seedScenario();
    const step = await seedStep(s.id);
    const bad = await call('PUT', `/api/scenarios/${s.id}/steps/${step.id}`, { ...owner, json: { conditionType: 'tag_exists' } });
    expect(bad.json().error).toBe('conditionValue must be a non-empty string when conditionType is set');
    const staff = await createStaff({ role: 'staff' });
    expect((await call('PUT', `/api/scenarios/${s.id}/steps/${step.id}`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
    expect((await call('DELETE', `/api/scenarios/${s.id}/steps/${step.id}`)).status).toBe(401);
  });
});

describe('POST /api/scenarios/:id/steps/reorder', () => {
  it('入れ替えても UNIQUE にぶつからず、分岐先も書き換える', async () => {
    const s = await seedScenario();
    const one = await seedStep(s.id, { stepOrder: 1, nextStepOnFalse: 3 });
    const two = await seedStep(s.id, { stepOrder: 2 });
    const three = await seedStep(s.id, { stepOrder: 3 });
    const res = await call('POST', `/api/scenarios/${s.id}/steps/reorder`, {
      ...owner,
      json: { orders: [{ stepId: two.id, stepOrder: 3 }, { stepId: three.id, stepOrder: 2 }] },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    const rows = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.scenarioId, s.id));
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(two.id)!.stepOrder).toBe(3);
    expect(byId.get(three.id)!.stepOrder).toBe(2);
    expect(byId.get(one.id)!.nextStepOnFalse).toBe(2);
  });

  it('orders の誤りは 400、staff は 403', async () => {
    const s = await seedScenario();
    expect((await call('POST', `/api/scenarios/${s.id}/steps/reorder`, { ...owner, json: { orders: [] } })).json()).toEqual({
      success: false,
      error: 'orders must be a non-empty array',
    });
    const bad = await call('POST', `/api/scenarios/${s.id}/steps/reorder`, { ...owner, json: { orders: [{ stepId: 'x', stepOrder: 0 }] } });
    expect(bad.json().error).toBe('invalid orders entry');
    const staff = await createStaff({ role: 'staff' });
    expect((await call('POST', `/api/scenarios/${s.id}/steps/reorder`, { bearer: staff.apiKey, json: { orders: [] } })).status).toBe(403);
  });
});

describe('GET /api/scenarios/:id/preview', () => {
  it('JST の時刻で Day と曜日を出し、テンプレートの本文を返す', async () => {
    const s = await seedScenario({ deliveryMode: 'absolute_time' });
    const [tpl] = await testDb()
      .insert(templates)
      .values({ id: crypto.randomUUID(), name: 'tpl', messageType: 'text', messageContent: 'テンプレ' })
      .returning();
    await seedStep(s.id, { stepOrder: 1, offsetDays: 0, deliveryTime: '09:00' });
    await seedStep(s.id, { stepOrder: 2, offsetDays: 1, deliveryTime: '09:00', templateId: tpl!.id });
    // 2026-03-02（月）14:32 JST に登録
    const res = await call('GET', `/api/scenarios/${s.id}/preview?startAt=${encodeURIComponent('2026-03-02T14:32:00+09:00')}`, owner);
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.startAt).toBe('2026-03-02T14:32:00.000+09:00');
    // 1通目の 09:00 は過去なので今に寄る。2通目は翌日 09:00
    expect(data.steps[0]).toMatchObject({ deliveryAt: '2026-03-02T14:32:00.000+09:00', deliveryAtLabel: 'Day 0 14:32 (月)' });
    expect(data.steps[1]).toMatchObject({ deliveryAt: '2026-03-03T09:00:00.000+09:00', deliveryAtLabel: 'Day 1 09:00 (火)', messageContent: 'テンプレ' });
  });

  it('無ければ 404、startAt の不正は 400、未認証は 401', async () => {
    expect((await call('GET', '/api/scenarios/nope/preview', owner)).status).toBe(404);
    const s = await seedScenario();
    expect((await call('GET', `/api/scenarios/${s.id}/preview?startAt=garbage`, owner)).status).toBe(400);
    expect((await call('GET', `/api/scenarios/${s.id}/preview`)).status).toBe(401);
  });
});

describe('GET /api/scenarios/:id/stats と enrollments', () => {
  it('到達率と、登録者の次のステップを返す', async () => {
    const s = await seedScenario();
    const one = await seedStep(s.id, { stepOrder: 1 });
    await seedStep(s.id, { stepOrder: 2, conditionType: 'tag_exists', conditionValue: 't' });
    const f1 = await createFriend();
    const f2 = await createFriend();
    await testDb().insert(friendScenarios).values([
      { id: crypto.randomUUID(), friendId: f1.id, scenarioId: s.id, currentStepOrder: 1, status: 'active', updatedAt: '2026-01-02T00:00:00.000' },
      { id: crypto.randomUUID(), friendId: f2.id, scenarioId: s.id, currentStepOrder: 2, status: 'completed', updatedAt: '2026-01-01T00:00:00.000' },
    ]);
    await testDb().insert(messagesLog).values({
      id: crypto.randomUUID(),
      friendId: f1.id,
      direction: 'outgoing',
      messageType: 'text',
      content: 'hi',
      scenarioStepId: one.id,
      source: 'scenario',
    });

    const stats = (await call('GET', `/api/scenarios/${s.id}/stats`, owner)).json().data;
    expect(stats).toEqual({
      enrolledTotal: 2,
      activeNow: 1,
      completed: 1,
      paused: 0,
      steps: [
        { stepOrder: 1, reachedCount: 1, reachRate: 0.5 },
        { stepOrder: 2, reachedCount: 0, reachRate: 0 },
      ],
    });

    const list = (await call('GET', `/api/scenarios/${s.id}/enrollments`, owner)).json().data;
    expect(list.map((e: { friendId: string }) => e.friendId)).toEqual([f1.id, f2.id]);
    expect(list[0]).toMatchObject({
      lineUserId: f1.lineUserId,
      currentStepOrder: 1,
      nextStep: { stepOrder: 2, conditionType: 'tag_exists', conditionValue: 't', nextStepOnFalse: null },
      note: '次のステップ(order=2)に条件 tag_exists が設定されています',
    });
    expect(list[1]).toMatchObject({ nextStep: null, note: null });
    const filtered = (await call('GET', `/api/scenarios/${s.id}/enrollments?status=completed&limit=1`, owner)).json().data;
    expect(filtered.map((e: { friendId: string }) => e.friendId)).toEqual([f2.id]);
  });

  it('無ければ 404、未認証は 401', async () => {
    expect((await call('GET', '/api/scenarios/nope/stats', owner)).json()).toEqual({ success: false, error: 'Scenario not found' });
    expect((await call('GET', '/api/scenarios/nope/enrollments', owner)).status).toBe(404);
    expect((await call('GET', '/api/scenarios/nope/stats')).status).toBe(401);
  });
});

describe('POST /api/scenarios/:id/enroll/:friendId', () => {
  it('staff でも登録でき、current_step_order は -1、LINE には送らない。二度目は 409', async () => {
    const s = await seedScenario();
    await seedStep(s.id);
    const friend = await createFriend();
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/scenarios/${s.id}/enroll/${friend.id}`, { bearer: staff.apiKey });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ friendId: friend.id, scenarioId: s.id, currentStepOrder: -1, status: 'active' });
    const again = await call('POST', `/api/scenarios/${s.id}/enroll/${friend.id}`, { bearer: staff.apiKey });
    expect(again.status).toBe(409);
    expect(again.json()).toEqual({ success: false, error: 'Already enrolled in this scenario' });
  });

  it('シナリオか友だちが無ければ 404、未認証は 401', async () => {
    const s = await seedScenario();
    const friend = await createFriend();
    expect((await call('POST', `/api/scenarios/nope/enroll/${friend.id}`, owner)).json().error).toBe('Scenario not found');
    expect((await call('POST', `/api/scenarios/${s.id}/enroll/nope`, owner)).json()).toEqual({ success: false, error: 'Friend not found' });
    expect((await call('POST', `/api/scenarios/${s.id}/enroll/${friend.id}`)).status).toBe(401);
  });
});

