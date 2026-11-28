import { adConversionLogs, adPlatforms, refTracking } from '@schema';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { googleConversionDateTime, refCreatedAtMs, sendAdConversions, X_NOT_SUPPORTED_MESSAGE } from '../../src/server/adplatforms';
import { call, createFriend, createStaff, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';
import { stubExternal } from './_external';

let owner: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  owner = await createStaff({ role: 'owner' });
  member = await createStaff({ role: 'staff' });
});

async function insertPlatform(name: string, config: Record<string, unknown>, values: Partial<typeof adPlatforms.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(adPlatforms)
    .values({ id: crypto.randomUUID(), name, config: JSON.stringify(config), ...values })
    .returning();
  return row!;
}

async function insertClick(friendId: string, values: Partial<typeof refTracking.$inferInsert> = {}) {
  await testDb()
    .insert(refTracking)
    .values({ id: crypto.randomUUID(), refCode: 'ad', friendId, createdAt: '2026-11-20 03:00:00', ipAddress: '203.0.113.5', userAgent: 'UA', ...values });
}

const META_CONFIG = { pixel_id: '1234567890', access_token: 'EAAB-secret-token-xyz', test_event_code: 'TEST1' };

describe('/api/ad-platforms', () => {
  it('作成と更新の応答でも config を伏せる（GET と同じ形）', async () => {
    const created = await call('POST', '/api/ad-platforms', { bearer: owner.apiKey, json: { name: 'meta', displayName: 'Meta', config: META_CONFIG } });
    expect(created.status).toBe(201);
    const data = created.json().data;
    expect(data.config).toEqual({ pixel_id: '1234****7890', access_token: 'EAAB****-xyz', test_event_code: 'TEST1' });
    expect(created.text).not.toContain('secret-token');

    const updated = await call('PUT', `/api/ad-platforms/${data.id}`, {
      bearer: owner.apiKey,
      json: { config: { ...META_CONFIG, access_token: 'NEWTOKEN-very-long' }, isActive: false },
    });
    expect(updated.status).toBe(200);
    expect(updated.json().data).toMatchObject({ isActive: false, config: { access_token: 'NEWT****long' } });
    expect(updated.text).not.toContain('NEWTOKEN-very-long');

    const list = await call('GET', '/api/ad-platforms', { bearer: member.apiKey });
    expect(list.json().data[0].config.access_token).toBe('NEWT****long');
  });

  it('入力の誤りは 400、無い id の PUT は 404、DELETE は無くても成功', async () => {
    const missing = await call('POST', '/api/ad-platforms', { bearer: owner.apiKey, json: { name: 'meta' } });
    expect(missing.json()).toEqual({ success: false, error: 'name and config are required' });
    const badName = await call('POST', '/api/ad-platforms', { bearer: owner.apiKey, json: { name: 'yahoo', config: {} } });
    expect(badName.json()).toEqual({ success: false, error: 'name must be one of: meta, x, google, tiktok' });
    expect((await call('PUT', '/api/ad-platforms/nope', { bearer: owner.apiKey, json: {} })).status).toBe(404);
    expect((await call('DELETE', '/api/ad-platforms/nope', { bearer: owner.apiKey })).json()).toEqual({ success: true, data: null });
  });

  it('staff の役割では登録・更新・削除・試験ができない、未認証は 401', async () => {
    const row = await insertPlatform('meta', META_CONFIG);
    expect((await call('POST', '/api/ad-platforms', { bearer: member.apiKey, json: { name: 'meta', config: {} } })).status).toBe(403);
    expect((await call('PUT', `/api/ad-platforms/${row.id}`, { bearer: member.apiKey, json: {} })).status).toBe(403);
    expect((await call('DELETE', `/api/ad-platforms/${row.id}`, { bearer: member.apiKey })).status).toBe(403);
    expect((await call('POST', '/api/ad-platforms/test', { bearer: member.apiKey, json: { platform: 'meta', eventName: 'Lead' } })).status).toBe(403);
    expect((await call('GET', '/api/ad-platforms')).status).toBe(401);
  });

  it('logs は新しい順で、limit の上限は 500', async () => {
    const row = await insertPlatform('meta', META_CONFIG);
    const friend = await createFriend();
    for (let i = 0; i < 3; i++) {
      await testDb()
        .insert(adConversionLogs)
        .values({ id: `log${i}`, adPlatformId: row.id, friendId: friend.id, eventName: 'Lead', status: 'sent', createdAt: `2026-11-2${i}T00:00:00.000+09:00` });
    }
    const res = await call('GET', `/api/ad-platforms/${row.id}/logs?limit=2`, { bearer: member.apiKey });
    expect(res.json().data.map((l: { id: string }) => l.id)).toEqual(['log2', 'log1']);
    expect(res.json().data[0]).toEqual({
      id: 'log2',
      adPlatformId: row.id,
      friendId: friend.id,
      eventName: 'Lead',
      clickId: null,
      clickIdType: null,
      status: 'sent',
      errorMessage: null,
      createdAt: '2026-11-22T00:00:00.000+09:00',
    });
    expect((await call('GET', `/api/ad-platforms/${row.id}/logs?limit=99999`, { bearer: member.apiKey })).json().data).toHaveLength(3);
  });
});

describe('POST /api/ad-platforms/test', () => {
  it('friendId なしは設定の確認だけ。無い・無効なプラットフォームは 404、必須欠けは 400', async () => {
    await insertPlatform('meta', META_CONFIG);
    await insertPlatform('google', {}, { isActive: 0 });
    const res = await call('POST', '/api/ad-platforms/test', { bearer: owner.apiKey, json: { platform: 'meta', eventName: 'Lead' } });
    expect(res.json().data.message).toBe('Platform "meta" is configured and active. Provide friendId to send a test conversion.');
    const inactive = await call('POST', '/api/ad-platforms/test', { bearer: owner.apiKey, json: { platform: 'google', eventName: 'Lead' } });
    expect(inactive.status).toBe(404);
    expect(inactive.json().error).toBe('Platform "google" not found or inactive');
    const bad = await call('POST', '/api/ad-platforms/test', { bearer: owner.apiKey, json: { platform: 'meta' } });
    expect(bad.json()).toEqual({ success: false, error: 'platform and eventName are required' });
  });

  it('friendId があれば、指定したプラットフォームにだけ送る', async () => {
    const meta = await insertPlatform('meta', META_CONFIG);
    await insertPlatform('tiktok', { pixel_code: 'PIX', access_token: 'tt-token-123456' });
    const friend = await createFriend();
    await insertClick(friend.id, { fbclid: 'FB123', ttclid: 'TT456' });
    const calls = stubExternal();

    const res = await call('POST', '/api/ad-platforms/test', { bearer: owner.apiKey, json: { platform: 'meta', eventName: 'Lead', friendId: friend.id } });
    expect(res.json().data.message).toBe('Test conversion sent via full pipeline');
    expect(calls.map((c) => c.host)).toEqual(['graph.facebook.com']);
    const sent = JSON.parse(calls[0]!.body);
    expect(sent.access_token).toBe(META_CONFIG.access_token);
    expect(sent.test_event_code).toBe('TEST1');
    // fbc の時刻はクリックの時刻（ref_tracking.created_at）
    expect(sent.data[0].user_data.fbc).toBe(`fb.1.${Date.parse('2026-11-20T03:00:00Z')}.FB123`);
    expect(sent.data[0].event_id).toEqual(expect.any(String));
    const logs = await testDb().select().from(adConversionLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ adPlatformId: meta.id, clickId: 'FB123', clickIdType: 'fbclid', status: 'sent' });
  });
});

describe('sendAdConversions', () => {
  it('媒体の失敗は failed として残し、他の媒体は送る。X は送らずに failed', async () => {
    const google = await insertPlatform('google', { customer_id: '111', conversion_action_id: '222', oauth_token: 'g-token', developer_token: 'dev' });
    const x = await insertPlatform('x', { pixel_id: 'xp' });
    const tiktok = await insertPlatform('tiktok', { pixel_code: 'PIX', access_token: 'tt' });
    const friend = await createFriend();
    await insertClick(friend.id, { gclid: 'G1', twclid: 'T1', ttclid: 'TT1' });
    const calls = stubExternal((c) => (c.host === 'business-api.tiktok.com' ? new Response('bad', { status: 400 }) : new Response('{}')));

    const now = new Date('2026-11-25T15:30:45Z');
    const results = await sendAdConversions(friend.id, 'Purchase', 5000, { now });
    expect(new Map(results.map((r) => [r.platformId, r.status]))).toEqual(
      new Map([
        [google.id, 'sent'],
        [x.id, 'failed'],
        [tiktok.id, 'failed'],
      ]),
    );
    expect(calls.map((c) => c.host).sort()).toEqual(['business-api.tiktok.com', 'googleads.googleapis.com']);
    const googleCall = calls.find((c) => c.host === 'googleads.googleapis.com')!;
    expect(googleCall.headers.authorization).toBe('Bearer g-token');
    expect(JSON.parse(googleCall.body).conversions[0]).toMatchObject({
      gclid: 'G1',
      conversion_action: 'customers/111/conversionActions/222',
      conversion_date_time: '2026-11-26 00:30:45+09:00',
      conversion_value: 5000,
      currency_code: 'JPY',
    });
    const logs = await testDb().select().from(adConversionLogs);
    expect(logs.find((l) => l.adPlatformId === x.id)?.errorMessage).toBe(X_NOT_SUPPORTED_MESSAGE);
    expect(logs.find((l) => l.adPlatformId === tiktok.id)?.errorMessage).toContain('TikTok Events API error: 400');
  });

  it('クリック ID のある流入が無ければ何も送らない', async () => {
    await insertPlatform('meta', META_CONFIG);
    const friend = await createFriend();
    await insertClick(friend.id);
    const calls = stubExternal();
    expect(await sendAdConversions(friend.id, 'Lead')).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('時刻の形', () => {
    expect(googleConversionDateTime(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01-01 09:00:00+09:00');
    expect(refCreatedAtMs('2026-11-20T12:00:00.000+09:00', 0)).toBe(Date.parse('2026-11-20T03:00:00Z'));
    expect(refCreatedAtMs(null, 7)).toBe(7);
  });
});
