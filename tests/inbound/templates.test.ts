import { autoReplies, messageTemplates, templates } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { keys, makeAutoReply, makeAutomation, makeScenarioStep, makeTemplate } from './ops-fixtures';

const auth = { bearer: FAKE_ENV_KEY };

describe('/api/templates', () => {
  it('一覧に使用数（自動応答 + オートメーション + シナリオ）を付け、category で絞る', async () => {
    const t1 = await makeTemplate({ category: 'promo', createdAt: '2026-01-01T00:00:00.000' });
    const t2 = await makeTemplate({ createdAt: '2026-01-02T00:00:00.000' });
    await makeAutoReply({ templateId: t1.id });
    await makeAutomation({ actions: JSON.stringify([{ type: 'send_message', params: { template_id: t1.id } }]) });
    await makeAutomation({ actions: 'broken' });
    await makeScenarioStep(t1.id);

    const res = await call('GET', '/api/templates', auth);
    expect(res.status).toBe(200);
    expect(res.json().data.map((t: { id: string; usageCount: number }) => [t.id, t.usageCount])).toEqual([
      [t2.id, 0],
      [t1.id, 3],
    ]);
    expect(res.json().data[1]).toEqual({
      id: t1.id,
      name: t1.name,
      category: 'promo',
      messageType: 'text',
      messageContent: 'body',
      usageCount: 3,
      createdAt: t1.createdAt,
      updatedAt: t1.updatedAt,
    });
    const promo = await call('GET', '/api/templates?category=promo', auth);
    expect(promo.json().data).toHaveLength(1);
  });

  it('1件には usedBy（自動応答とオートメーション）、usages には自動応答とシナリオ', async () => {
    const t = await makeTemplate();
    const reply = await makeAutoReply({ templateId: t.id, keyword: 'k', matchType: 'contains' });
    const rule = await makeAutomation({ name: 'r', eventType: 'friend_add', actions: JSON.stringify([{ params: { template_id: t.id } }]) });
    const { scenario, step } = await makeScenarioStep(t.id, 2);

    const one = await call('GET', `/api/templates/${t.id}`, auth);
    expect(one.json().data.usedBy).toEqual({
      autoReplies: [{ id: reply.id, keyword: 'k', matchType: 'contains', lineAccountId: null }],
      automations: [{ id: rule.id, name: 'r', eventType: 'friend_add' }],
    });
    const usages = await call('GET', `/api/templates/${t.id}/usages`, auth);
    expect(usages.json().data).toEqual({
      autoReplies: [{ id: reply.id, keyword: 'k', lineAccountId: null }],
      scenarioSteps: [{ scenarioId: scenario.id, scenarioName: scenario.name, stepId: step.id, stepOrder: 2 }],
    });
  });

  it('無ければ 404 `Template not found`', async () => {
    for (const path of ['/api/templates/none', '/api/templates/none/usages']) {
      const res = await call('GET', path, auth);
      expect(res.status).toBe(404);
      expect(res.json()).toEqual({ success: false, error: 'Template not found' });
    }
  });

  it('作成は 201。必須が欠けると 400、messageType が DB の型でなければ 400', async () => {
    const res = await call('POST', '/api/templates', { ...auth, json: { name: 'n', messageType: 'flex', messageContent: '{}' } });
    expect(res.status).toBe(201);
    expect(res.json().data).toEqual({ id: expect.any(String), name: 'n', category: 'general', messageType: 'flex', createdAt: expect.any(String) });
    const missing = await call('POST', '/api/templates', { ...auth, json: { name: 'n' } });
    expect(missing.json()).toEqual({ success: false, error: 'name, messageType, messageContent are required' });
    const badType = await call('POST', '/api/templates', { ...auth, json: { name: 'n', messageType: 'video', messageContent: 'x' } });
    expect(badType.status).toBe(400);
    expect(badType.json()).toEqual({ success: false, error: 'messageType must be one of text, image, flex, carousel' });
  });

  it('更新は送った項目だけ。無ければ 404 `Not found`', async () => {
    const t = await makeTemplate({ category: 'a' });
    const res = await call('PUT', `/api/templates/${t.id}`, { ...auth, json: { name: 'renamed' } });
    expect(res.json().data).toEqual({ id: t.id, name: 'renamed', category: 'a', messageType: 'text', messageContent: 'body' });
    const missing = await call('PUT', '/api/templates/none', { ...auth, json: { name: 'x' } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Not found' });
  });

  it('削除。オートメーションが参照していれば 409 と usedBy、自動応答は SET NULL', async () => {
    const used = await makeTemplate();
    await makeAutomation({ actions: JSON.stringify([{ params: { template_id: used.id } }]) });
    const refused = await call('DELETE', `/api/templates/${used.id}`, auth);
    expect(refused.status).toBe(409);
    expect(refused.json()).toMatchObject({
      success: false,
      error: 'automation rule (1 件) でこのテンプレートを参照しています。先にそちらの参照を解除してください。',
      usedBy: { automations: [expect.any(Object)] },
    });

    const free = await makeTemplate();
    const reply = await makeAutoReply({ templateId: free.id });
    expect((await call('DELETE', `/api/templates/${free.id}`, auth)).json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(templates).where(eq(templates.id, free.id))).toEqual([]);
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.id, reply.id));
    expect(row!.templateId).toBeNull();
  });

  it('staff は読めるが書けない（403）。admin は書ける。未認証は 401', async () => {
    const k = await keys();
    const t = await makeTemplate();
    expect((await call('GET', '/api/templates', { bearer: k.staff })).status).toBe(200);
    expect((await call('GET', `/api/templates/${t.id}`, { bearer: k.staff })).status).toBe(200);
    expect((await call('GET', `/api/templates/${t.id}/usages`, { bearer: k.staff })).status).toBe(200);

    const create = { name: 'n', messageType: 'text', messageContent: 'x' };
    const denied = await call('POST', '/api/templates', { bearer: k.staff, json: create });
    expect(denied.status).toBe(403);
    expect(denied.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect((await call('PUT', `/api/templates/${t.id}`, { bearer: k.staff, json: { name: 'x' } })).status).toBe(403);
    expect((await call('DELETE', `/api/templates/${t.id}`, { bearer: k.staff })).status).toBe(403);
    const [unchanged] = await testDb().select().from(templates).where(eq(templates.id, t.id));
    expect(unchanged).toMatchObject({ id: t.id, name: t.name });
    expect(await testDb().select().from(templates)).toHaveLength(1);

    expect((await call('POST', '/api/templates', { bearer: k.admin, json: create })).status).toBe(201);
    expect((await call('PUT', `/api/templates/${t.id}`, { bearer: k.admin, json: { name: 'by-admin' } })).status).toBe(200);
    expect((await call('DELETE', `/api/templates/${t.id}`, { bearer: k.admin })).status).toBe(200);
    expect((await call('POST', '/api/templates', { bearer: k.owner, json: create })).status).toBe(201);

    expect((await call('GET', '/api/templates')).status).toBe(401);
    expect((await call('POST', '/api/templates', { json: {} })).status).toBe(401);
  });
});

describe('/api/message-templates', () => {
  it('作って、名前の順に並べ、変えて、消す', async () => {
    const b = await call('POST', '/api/message-templates', { ...auth, json: { name: 'b', messageType: 'text', messageContent: 'hi' } });
    expect(b.status).toBe(201);
    expect(b.json().data).toMatchObject({ name: 'b', messageType: 'text', messageContent: 'hi' });
    await call('POST', '/api/message-templates', { ...auth, json: { name: 'a', messageType: 'flex', messageContent: '{"type":"bubble"}' } });
    const list = await call('GET', '/api/message-templates', auth);
    expect(list.json().data.map((t: { name: string }) => t.name)).toEqual(['a', 'b']);

    const id = b.json().data.id;
    expect((await call('GET', `/api/message-templates/${id}`, auth)).json().data.name).toBe('b');
    const updated = await call('PUT', `/api/message-templates/${id}`, { ...auth, json: { messageContent: 'bye' } });
    expect(updated.json().data).toMatchObject({ name: 'b', messageContent: 'bye' });

    const deleted = await call('DELETE', `/api/message-templates/${id}`, auth);
    expect(deleted.json()).toEqual({ success: true });
    expect(await testDb().select().from(messageTemplates).where(eq(messageTemplates.id, id))).toEqual([]);
  });

  it('staff は読めるが書けない（403）。admin は書ける', async () => {
    const k = await keys();
    const created = await call('POST', '/api/message-templates', { ...auth, json: { name: 'n', messageType: 'text', messageContent: 'hi' } });
    const id = created.json().data.id;
    const body = { name: 'm', messageType: 'text', messageContent: 'x' };

    expect((await call('GET', '/api/message-templates', { bearer: k.staff })).status).toBe(200);
    expect((await call('GET', `/api/message-templates/${id}`, { bearer: k.staff })).status).toBe(200);
    expect((await call('POST', '/api/message-templates', { bearer: k.staff, json: body })).status).toBe(403);
    expect((await call('PUT', `/api/message-templates/${id}`, { bearer: k.staff, json: { messageContent: 'bye' } })).status).toBe(403);
    expect((await call('DELETE', `/api/message-templates/${id}`, { bearer: k.staff })).status).toBe(403);
    const [row] = await testDb().select().from(messageTemplates).where(eq(messageTemplates.id, id));
    expect(row).toMatchObject({ name: 'n', messageContent: 'hi' });
    expect(await testDb().select().from(messageTemplates)).toHaveLength(1);

    expect((await call('POST', '/api/message-templates', { bearer: k.admin, json: body })).status).toBe(201);
    expect((await call('PUT', `/api/message-templates/${id}`, { bearer: k.admin, json: { messageContent: 'bye' } })).status).toBe(200);
    expect((await call('DELETE', `/api/message-templates/${id}`, { bearer: k.admin })).json()).toEqual({ success: true });
  });

  it('入力の誤りは 400', async () => {
    const cases: Array<[unknown, string]> = [
      [{ name: 'n' }, 'name, messageType, messageContent are required'],
      [{ name: 'n', messageType: 'image', messageContent: 'x' }, 'messageType must be text or flex'],
      [{ name: 'n', messageType: 'flex', messageContent: '{' }, 'messageContent must be valid JSON for flex type'],
    ];
    for (const [json, error] of cases) {
      const res = await call('POST', '/api/message-templates', { ...auth, json });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error });
    }
  });

  it('PUT で型を flex にすると、今の本文を JSON として確かめる', async () => {
    const created = await call('POST', '/api/message-templates', { ...auth, json: { name: 'n', messageType: 'text', messageContent: 'plain' } });
    const res = await call('PUT', `/api/message-templates/${created.json().data.id}`, { ...auth, json: { messageType: 'flex' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('messageContent must be valid JSON for flex type');
  });

  it('無ければ 404 `Not found`。未認証は 401', async () => {
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const res = await call(method, '/api/message-templates/none', { ...auth, json: method === 'PUT' ? {} : undefined });
      expect(res.status).toBe(404);
      expect(res.json()).toEqual({ success: false, error: 'Not found' });
    }
    expect((await call('GET', '/api/message-templates')).status).toBe(401);
  });
});
