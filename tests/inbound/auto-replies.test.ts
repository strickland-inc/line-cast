import { autoReplies, automations } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { createTemplate } from '../core/fixtures';
import { call, cookieSession, createLineAccount, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

/** baseline が入れる組み込みの行（マイルの残高） */
const BUILTIN = 'builtin-mileage-wallet-keyword';
const ADMIN_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };

async function insertRule(values: Partial<typeof autoReplies.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(autoReplies)
    .values({ id: crypto.randomUUID(), keyword: 'hello', responseContent: 'hi', ...values })
    .returning();
  return row!;
}

describe('GET /api/auto-replies', () => {
  it('アカウントごとに実際に返信するかを付けて返す', async () => {
    const a = await createLineAccount({ name: 'A' });
    const b = await createLineAccount({ name: 'B' });
    await createLineAccount({ name: 'C', isActive: 0 });
    const inline = await insertRule({ keyword: 'price', createdAt: '2026-01-01T00:00:00.000' });
    const silent = await insertRule({ keyword: 'menu', responseType: 'silent', responseContent: '', createdAt: '2026-01-02T00:00:00.000' });
    const scoped = await insertRule({ keyword: 'only-b', lineAccountId: b.id, createdAt: '2026-01-03T00:00:00.000' });
    await testDb().insert(automations).values({
      id: crypto.randomUUID(),
      name: 'menu reply',
      eventType: 'message_received',
      conditions: JSON.stringify({ keyword: 'menu' }),
      actions: JSON.stringify([{ type: 'send_message', params: {} }]),
      lineAccountId: a.id,
    });

    const res = await call('GET', '/api/auto-replies', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    const data = (res.json().data as Array<{ id: string; effectiveAccounts: unknown[] }>).filter((r) => r.id !== BUILTIN);
    expect(data.map((r) => r.id)).toEqual([scoped.id, silent.id, inline.id]);
    expect(data[0]).toEqual({
      id: scoped.id,
      keyword: 'only-b',
      matchType: 'exact',
      responseType: 'text',
      responseContent: 'hi',
      templateId: null,
      lineAccountId: b.id,
      isActive: true,
      createdAt: '2026-01-03T00:00:00.000',
      effectiveAccounts: [
        { accountId: a.id, accountName: 'A', status: 'not_applicable', via: null },
        { accountId: b.id, accountName: 'B', status: 'reply', via: 'inline' },
      ],
    });
    expect(data[1]!.effectiveAccounts).toEqual([
      { accountId: a.id, accountName: 'A', status: 'reply', via: 'automation' },
      { accountId: b.id, accountName: 'B', status: 'silent', via: null },
    ]);

    const filtered = await call('GET', `/api/auto-replies?accountId=${a.id}`, { bearer: FAKE_ENV_KEY });
    expect(filtered.json().data.map((r: { id: string }) => r.id).filter((id: string) => id !== BUILTIN)).toEqual([silent.id, inline.id]);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/auto-replies')).status).toBe(401);
  });
});

describe('GET /api/auto-replies/:id', () => {
  it('1件を返す。無ければ 404', async () => {
    const staff = await createStaff({ role: 'staff' });
    const rule = await insertRule();
    const res = await call('GET', `/api/auto-replies/${rule.id}`, { bearer: staff.apiKey });
    expect(res.json().data).toMatchObject({ id: rule.id, keyword: 'hello', isActive: true });
    expect(res.json().data.effectiveAccounts).toBeUndefined();
    const missing = await call('GET', '/api/auto-replies/nope', { bearer: staff.apiKey });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Auto-reply not found' });
  });
});

describe('POST /api/auto-replies', () => {
  it('201 で作る。テンプレートを指定して本文が空なら、テンプレートの値を写す', async () => {
    const template = await createTemplate({ messageType: 'flex', messageContent: '{"type":"bubble"}' });
    const res = await call('POST', '/api/auto-replies', {
      bearer: FAKE_ENV_KEY,
      json: { keyword: 'flex', matchType: 'contains', templateId: template.id },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({
      keyword: 'flex',
      matchType: 'contains',
      responseType: 'flex',
      responseContent: '{"type":"bubble"}',
      templateId: template.id,
      lineAccountId: null,
      isActive: true,
    });
  });

  it('cookie のセッションでも作れる（CSRF つき）', async () => {
    const admin = await createStaff({ role: 'admin' });
    const res = await call('POST', '/api/auto-replies', {
      ...cookieSession(admin.apiKey),
      json: { keyword: 'q', responseType: 'silent' },
    });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ responseType: 'silent', responseContent: '' });
  });

  it('入力の誤りは 400', async () => {
    const cases: Array<[unknown, string]> = [
      [{ responseContent: 'x' }, 'keyword is required'],
      [{ keyword: 'x' }, 'templateId or responseContent required (unless responseType=silent)'],
      [{ keyword: 'x', responseContent: 'y', matchType: 'regex' }, 'matchType must be exact or contains'],
      [{ keyword: 'x', templateId: 'missing' }, 'Template not found'],
    ];
    for (const [json, error] of cases) {
      const res = await call('POST', '/api/auto-replies', { bearer: FAKE_ENV_KEY, json });
      expect(res.status).toBe(400);
      expect(res.json()).toEqual({ success: false, error });
    }
  });

  it('staff は 403、未認証は 401', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', '/api/auto-replies', { bearer: staff.apiKey, json: { keyword: 'x', responseContent: 'y' } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(ADMIN_ONLY);
    expect((await call('POST', '/api/auto-replies', { json: { keyword: 'x', responseContent: 'y' } })).status).toBe(401);
  });
});

describe('PUT /api/auto-replies/:id', () => {
  it('送った項目だけ変える。templateId だけ送るとテンプレートの値で本文と型を上書きする', async () => {
    const rule = await insertRule({ responseContent: 'old' });
    const off = await call('PUT', `/api/auto-replies/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { isActive: false } });
    expect(off.json().data).toMatchObject({ isActive: false, responseContent: 'old', keyword: 'hello' });

    const template = await createTemplate({ messageType: 'text', messageContent: 'from tpl' });
    const res = await call('PUT', `/api/auto-replies/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { templateId: template.id } });
    expect(res.json().data).toMatchObject({ templateId: template.id, responseContent: 'from tpl', responseType: 'text' });
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.id, rule.id));
    expect(row!.createdAt).toBe(rule.createdAt);
  });

  it('無ければ 404、型の誤りは 400、staff は 403', async () => {
    const staff = await createStaff({ role: 'staff' });
    expect((await call('PUT', '/api/auto-replies/nope', { bearer: FAKE_ENV_KEY, json: {} })).status).toBe(404);
    const rule = await insertRule();
    const bad = await call('PUT', `/api/auto-replies/${rule.id}`, { bearer: FAKE_ENV_KEY, json: { isActive: 'yes' } });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'isActive must be a boolean' });
    expect((await call('PUT', `/api/auto-replies/${rule.id}`, { bearer: staff.apiKey, json: {} })).status).toBe(403);
  });
});

describe('DELETE /api/auto-replies/:id', () => {
  it('消して data:null。無ければ 404、staff は 403、未認証は 401', async () => {
    const rule = await insertRule();
    const staff = await createStaff({ role: 'staff' });
    expect((await call('DELETE', `/api/auto-replies/${rule.id}`, { bearer: staff.apiKey })).status).toBe(403);
    expect((await call('DELETE', `/api/auto-replies/${rule.id}`)).status).toBe(401);
    const res = await call('DELETE', `/api/auto-replies/${rule.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(autoReplies).where(eq(autoReplies.id, rule.id))).toHaveLength(0);
    expect((await call('DELETE', `/api/auto-replies/${rule.id}`, { bearer: FAKE_ENV_KEY })).status).toBe(404);
  });
});
