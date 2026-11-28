import { formSubmissions, forms, webinarCtas, webinarFollowupConfigs, webinars } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createLineAccount, createStaff, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { createForm } from './forms-fixtures';

const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

describe('GET /api/forms', () => {
  it('回答の新しい順に、回答のあったアカウントと LIFF の URL を付けて返す', async () => {
    const account = await createLineAccount({ liffId: '1234-abcd', name: 'A', displayOrder: 1 });
    const friend = await createFriend({ lineAccountId: account.id });
    const empty = await createForm({ name: 'empty' });
    const used = await createForm({ name: 'used', fields: '[{"name":"q","label":"Q","type":"text"}]' });
    await testDb().insert(formSubmissions).values({ id: 's1', formId: used.id, friendId: friend.id, data: '{}', createdAt: '2026-11-01T00:00:00.000+09:00' });

    const res = await call('GET', '/api/forms', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.map((f: { name: string }) => f.name)).toEqual(['used', 'empty']);
    expect(data[0]).toMatchObject({
      id: used.id,
      formUrl: `https://liff.line.me/1234-abcd?page=form&id=${used.id}`,
      fields: [{ name: 'q', label: 'Q', type: 'text' }],
      saveToMetadata: true,
      isActive: true,
      lastSubmittedAt: '2026-11-01T00:00:00.000+09:00',
      usedByAccounts: [{ id: account.id, name: 'A', country: null, displayOrder: 1, count: 1 }],
    });
    expect(data[1]).toMatchObject({ id: empty.id, lastSubmittedAt: null, usedByAccounts: [] });
  });

  it('LIFF ID が決まらなければ formUrl は null', async () => {
    await createForm();
    const res = await call('GET', '/api/forms', { bearer: FAKE_ENV_KEY });
    expect(res.json().data[0].formUrl).toBeNull();
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/forms');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('GET /api/forms/:id', () => {
  it('staff には管理用の全項目', async () => {
    const form = await createForm({ onSubmitWebhookUrl: 'https://hook.example.test/check?k=secret', onSubmitWebhookHeaders: '{"X-Key":"s"}' });
    const res = await call('GET', `/api/forms/${form.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({
      id: form.id,
      onSubmitWebhookUrl: 'https://hook.example.test/check?k=secret',
      onSubmitWebhookHeaders: '{"X-Key":"s"}',
      lastSubmittedAt: null,
      usedByAccounts: [],
    });
  });

  it('認証なしは公開形。webhook は origin と gate の id だけで、パスやヘッダを出さない', async () => {
    const form = await createForm({
      isActive: 0,
      onSubmitWebhookUrl: 'https://gate.example.test/engagement-gates/g%201/verify?token=secret',
      onSubmitWebhookHeaders: '{"Authorization":"Bearer x"}',
      onSubmitMessageContent: 'thanks',
    });
    const res = await call('GET', `/api/forms/${form.id}`);
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        id: form.id,
        name: form.name,
        description: null,
        fields: [],
        isActive: false,
        onSubmitMessageContent: 'thanks',
        onSubmitWebhookFailMessage: null,
        consultationWebinarSlug: null,
        hasSubmitWebhook: true,
        webhookOrigin: 'https://gate.example.test',
        webhookGateId: 'g 1',
      },
    });
  });

  it('公開形に、進行中のウェビナーの個別相談の slug を入れる', async () => {
    const form = await createForm();
    const now = '2026-11-01T00:00:00.000+09:00';
    await testDb().insert(webinars).values({ id: 'w1', title: 'W', slug: 'live-1', status: 'active', createdAt: now, updatedAt: now });
    await testDb().insert(webinarFollowupConfigs).values({ webinarId: 'w1', enabledAt: now, bookingMenuId: 'menu-1' });
    await testDb()
      .insert(webinarCtas)
      .values({ id: 'c1', webinarId: 'w1', atSeconds: 0, kind: 'form', title: 't', buttonLabel: 'b', formId: form.id, createdAt: now, updatedAt: now });
    const res = await call('GET', `/api/forms/${form.id}`);
    expect(res.json().data.consultationWebinarSlug).toBe('live-1');
  });

  it('無ければ 404', async () => {
    const res = await call('GET', '/api/forms/nope');
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Form not found' });
  });
});

describe('POST /api/forms', () => {
  it('201 で作る。saveToMetadata の省略は true', async () => {
    const res = await call('POST', '/api/forms', {
      bearer: FAKE_ENV_KEY,
      json: { name: '申込', fields: [{ name: 'email', label: 'メール', type: 'email', required: true }], onSubmitMessageType: 'text', onSubmitMessageContent: 'ok' },
    });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ name: '申込', saveToMetadata: true, isActive: true, submitCount: 0, onSubmitMessageType: 'text' });
    const [row] = await testDb().select().from(forms).where(eq(forms.id, data.id));
    expect(JSON.parse(row!.fields)).toEqual([{ name: 'email', label: 'メール', type: 'email', required: true }]);
    expect(row!.createdAt).toMatch(/\+09:00$/);
  });

  it('cookie のセッションでも作れる', async () => {
    const staff = await createStaff();
    const res = await call('POST', '/api/forms', { ...cookieSession(staff.apiKey), json: { name: 'x' } });
    expect(res.status).toBe(201);
  });

  it('name が無ければ 400 name is required', async () => {
    const res = await call('POST', '/api/forms', { bearer: FAKE_ENV_KEY, json: { description: 'd' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'name is required' });
  });

  it('未認証は 401', async () => {
    expect((await call('POST', '/api/forms', { json: { name: 'x' } })).status).toBe(401);
  });
});

describe('PUT /api/forms/:id', () => {
  it('送った項目だけを変える', async () => {
    const form = await createForm({ name: 'old', description: 'keep', onSubmitMessageContent: 'msg' });
    const res = await call('PUT', `/api/forms/${form.id}`, {
      bearer: FAKE_ENV_KEY,
      json: { name: 'new', isActive: false, onSubmitMessageContent: null },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ name: 'new', description: 'keep', isActive: false, onSubmitMessageContent: null });
  });

  it('無ければ 404、型の誤りは 400', async () => {
    const missing = await call('PUT', '/api/forms/nope', { bearer: FAKE_ENV_KEY, json: { name: 'x' } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Form not found' });
    const form = await createForm();
    const bad = await call('PUT', `/api/forms/${form.id}`, { bearer: FAKE_ENV_KEY, json: { isActive: 'yes' } });
    expect(bad.status).toBe(400);
    expect(bad.json().success).toBe(false);
  });

  it('未認証は 401', async () => {
    expect((await call('PUT', '/api/forms/x', { json: {} })).status).toBe(401);
  });
});

describe('DELETE /api/forms/:id', () => {
  it('参照しているウェビナーの CTA ごと消す', async () => {
    const form = await createForm();
    const now = '2026-11-01T00:00:00.000+09:00';
    await testDb().insert(webinars).values({ id: 'w1', title: 'W', slug: 's', createdAt: now, updatedAt: now });
    await testDb()
      .insert(webinarCtas)
      .values({ id: 'c1', webinarId: 'w1', atSeconds: 0, kind: 'form', title: 't', buttonLabel: 'b', formId: form.id, createdAt: now, updatedAt: now });
    const res = await call('DELETE', `/api/forms/${form.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(forms)).toHaveLength(0);
    expect(await testDb().select().from(webinarCtas)).toHaveLength(0);
  });

  it('無ければ 404、未認証は 401', async () => {
    expect((await call('DELETE', '/api/forms/nope', { bearer: FAKE_ENV_KEY })).status).toBe(404);
    expect((await call('DELETE', '/api/forms/nope')).status).toBe(401);
  });
});

describe('GET /api/forms/:id/submissions', () => {
  it('新しい順に、友だちの名前つきで返す', async () => {
    const form = await createForm();
    const friend = await createFriend({ displayName: '花子' });
    await testDb().insert(formSubmissions).values([
      { id: 'a', formId: form.id, friendId: friend.id, data: '{"q":1}', createdAt: '2026-11-01T00:00:00.000+09:00' },
      { id: 'b', formId: form.id, friendId: null, data: '{"q":2}', createdAt: '2026-11-02T00:00:00.000+09:00' },
    ]);
    const res = await call('GET', `/api/forms/${form.id}/submissions`, { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({
      success: true,
      data: [
        { id: 'b', formId: form.id, friendId: null, friendName: null, data: { q: 2 }, createdAt: '2026-11-02T00:00:00.000+09:00' },
        { id: 'a', formId: form.id, friendId: friend.id, friendName: '花子', data: { q: 1 }, createdAt: '2026-11-01T00:00:00.000+09:00' },
      ],
    });
  });

  it('フォームが無ければ 404、未認証は 401', async () => {
    expect((await call('GET', '/api/forms/nope/submissions', { bearer: FAKE_ENV_KEY })).json()).toEqual({ success: false, error: 'Form not found' });
    expect((await call('GET', '/api/forms/nope/submissions')).status).toBe(401);
  });
});
