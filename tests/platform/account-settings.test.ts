import { accountSettings } from '@schema';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createLineAccount, createStaff, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';

let admin: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  admin = await createStaff({ role: 'admin' });
  member = await createStaff({ role: 'staff' });
});

async function stored(lineAccountId: string, key: string) {
  const [row] = await testDb()
    .select()
    .from(accountSettings)
    .where(and(eq(accountSettings.lineAccountId, lineAccountId), eq(accountSettings.key, key)));
  return row;
}

describe('/api/account-settings/test-recipients', () => {
  it('PUT で保存し、GET で友だちの表示名と画像を返す', async () => {
    const account = await createLineAccount();
    const a = await createFriend({ displayName: 'A', pictureUrl: 'https://img.test/a.png' });
    const b = await createFriend({ displayName: 'B' });
    let res = await call('PUT', '/api/account-settings/test-recipients', {
      bearer: member.apiKey,
      json: { accountId: account.id, friendIds: [a.id, b.id, 'missing'] },
    });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect((await stored(account.id, 'test_recipients'))!.value).toBe(JSON.stringify([a.id, b.id, 'missing']));

    // 2 回目は上書き（UNIQUE(line_account_id, key) の UPSERT）
    res = await call('PUT', '/api/account-settings/test-recipients', { bearer: member.apiKey, json: { accountId: account.id, friendIds: [a.id] } });
    expect(res.status).toBe(200);

    res = await call('GET', `/api/account-settings/test-recipients?accountId=${account.id}`, { bearer: member.apiKey });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: [{ id: a.id, displayName: 'A', pictureUrl: 'https://img.test/a.png' }] });
  });

  it('未設定なら空の配列', async () => {
    const res = await call('GET', '/api/account-settings/test-recipients?accountId=none', { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: [] });
  });

  it('accountId が無ければ 400 accountId required', async () => {
    let res = await call('GET', '/api/account-settings/test-recipients', { bearer: member.apiKey });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'accountId required' });
    res = await call('PUT', '/api/account-settings/test-recipients', { bearer: member.apiKey, json: { friendIds: [] } });
    expect(res.json()).toEqual({ success: false, error: 'accountId required' });
  });

  it.each([
    ['friendIds が無い', { accountId: 'a' }],
    ['friendIds が配列でない', { accountId: 'a', friendIds: 'x' }],
    ['文字列でない要素', { accountId: 'a', friendIds: [1] }],
  ])('%s は 400', async (_label, json) => {
    const res = await call('PUT', '/api/account-settings/test-recipients', { bearer: member.apiKey, json });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'friendIds must be an array of strings' });
  });

  it('未認証は 401、cookie で CSRF が無ければ 403', async () => {
    expect((await call('GET', '/api/account-settings/test-recipients?accountId=a')).status).toBe(401);
    const res = await call('PUT', '/api/account-settings/test-recipients', {
      cookies: { lh_admin_session: member.apiKey },
      json: { accountId: 'a', friendIds: [] },
    });
    expect(res.status).toBe(403);
  });
});

describe.each([
  ['link-base-url', 'link_base_url'],
  ['tracked-link-base-url', 'tracked_link_base_url'],
])('/api/account-settings/%s', (path, key) => {
  const url = `/api/account-settings/${path}`;

  it('未設定なら null。PUT で末尾の / を外して保存し、GET で返す', async () => {
    let res = await call('GET', url, { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: null });

    res = await call('PUT', url, { bearer: admin.apiKey, json: { value: ' https://go.example.test/ ' } });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect((await stored('__global__', key))!.value).toBe(JSON.stringify('https://go.example.test'));

    res = await call('GET', url, { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: 'https://go.example.test' });
  });

  it('空文字（か value なし）で消す', async () => {
    await call('PUT', url, { bearer: admin.apiKey, json: { value: 'https://a.test' } });
    const res = await call('PUT', url, { bearer: admin.apiKey, json: {} });
    expect(res.status).toBe(200);
    expect(await stored('__global__', key)).toBeUndefined();
  });

  it('https:// で始まらなければ 400', async () => {
    const res = await call('PUT', url, { bearer: admin.apiKey, json: { value: 'http://a.test' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: `${key} must start with https://` });
  });

  it('PUT は owner・admin だけ（staff は 403）。cookie セッションの admin は通る', async () => {
    const res = await call('PUT', url, { bearer: member.apiKey, json: { value: 'https://a.test' } });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    const viaCookie = await call('PUT', url, { ...cookieSession(admin.apiKey), json: { value: 'https://a.test' } });
    expect(viaCookie.status).toBe(200);
  });

  it('未認証は 401', async () => {
    expect((await call('GET', url)).status).toBe(401);
    expect((await call('PUT', url, { json: { value: '' } })).status).toBe(401);
  });
});
