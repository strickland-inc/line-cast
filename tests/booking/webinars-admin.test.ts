import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createLineAccount, createStaff, testDb, testImages } from '../helpers';
import type { StaffRow } from '../helpers/factories';
import { count, insertWebinar } from './webinars-fixtures';

let owner: StaffRow;
let member: StaffRow;

beforeEach(async () => {
  owner = await createStaff({ role: 'owner' });
  member = await createStaff({ role: 'staff' });
});

const validBody = {
  title: ' AI ライブ ',
  slug: 'ai-live',
  status: 'active',
  durationSeconds: 1260.7,
  schedule: [{ type: 'daily', time: '10:00' }],
  cta: { label: '申し込む', url: 'https://example.test/cta', showAtSeconds: 600 },
};

describe('POST /api/webinars', () => {
  it('owner が作ると 200 で W の形を返す', async () => {
    const res = await call('POST', '/api/webinars', { bearer: owner.apiKey, json: validBody });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({
      title: 'AI ライブ',
      slug: 'ai-live',
      status: 'active',
      durationSeconds: 1260,
      schedule: [{ type: 'daily', time: '10:00' }],
      cta: { label: '申し込む', url: 'https://example.test/cta', showAtSeconds: 600 },
      videoPrefix: null,
    });
  });

  it('staff は 403、未認証は 401', async () => {
    expect((await call('POST', '/api/webinars', { bearer: member.apiKey, json: validBody })).status).toBe(403);
    expect((await call('POST', '/api/webinars', { json: validBody })).status).toBe(401);
  });

  it('入力の誤りは 400、slug の重複は 409', async () => {
    const bad = async (patch: Record<string, unknown>) =>
      (await call('POST', '/api/webinars', { bearer: owner.apiKey, json: { ...validBody, ...patch } })).json();
    expect(await bad({ title: ' ' })).toEqual({ success: false, error: 'title_required' });
    expect(await bad({ slug: 'A' })).toEqual({ success: false, error: 'invalid_slug' });
    expect(await bad({ status: 'live' })).toEqual({ success: false, error: 'invalid_status' });
    expect(await bad({ durationSeconds: -1 })).toEqual({ success: false, error: 'invalid_duration' });
    expect(await bad({ schedule: [{ type: 'daily', time: '25:00' }] })).toEqual({ success: false, error: 'invalid_schedule' });
    expect(await bad({ cta: { label: 'x', url: 'ftp://x', showAtSeconds: 0 } })).toEqual({ success: false, error: 'invalid_cta' });
    await call('POST', '/api/webinars', { bearer: owner.apiKey, json: validBody });
    const dupe = await call('POST', '/api/webinars', { bearer: owner.apiKey, json: validBody });
    expect(dupe.status).toBe(409);
    expect(dupe.json()).toEqual({ success: false, error: 'slug_taken' });
  });
});

describe('/api/webinars/:id', () => {
  it('一覧と1件は staff でも読める。無い id は 404', async () => {
    const w = await insertWebinar({ accountId: null });
    expect((await call('GET', '/api/webinars', { bearer: member.apiKey })).json().data).toHaveLength(1);
    expect((await call('GET', `/api/webinars/${w.id}`, { bearer: member.apiKey })).json().data.id).toBe(w.id);
    expect((await call('GET', '/api/webinars/none', { bearer: member.apiKey })).json()).toEqual({ success: false, error: 'Not found' });
  });

  it('PUT は送った項目だけ変える。staff は 403', async () => {
    const w = await insertWebinar({ accountId: null, title: '元' });
    const res = await call('PUT', `/api/webinars/${w.id}`, { bearer: owner.apiKey, json: { status: 'archived' } });
    expect(res.json().data).toMatchObject({ title: '元', status: 'archived' });
    expect((await call('PUT', `/api/webinars/${w.id}`, { bearer: member.apiKey, json: {} })).status).toBe(403);
  });

  it('DELETE は owner・admin だけ（staff は 403）。子の行も消える', async () => {
    const friend = await createFriend();
    const w = await insertWebinar({ accountId: null });
    await testDb().run(sql`
      INSERT INTO webinar_viewers (id, webinar_id, friend_id, session_start_at, joined_at) VALUES ('v1', ${w.id}, ${friend.id}, 1, 'x')`);
    expect((await call('DELETE', `/api/webinars/${w.id}`, { bearer: member.apiKey })).status).toBe(403);
    const res = await call('DELETE', `/api/webinars/${w.id}`, { bearer: owner.apiKey });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await count('webinars')).toBe(0);
    expect(await count('webinar_viewers')).toBe(0);
  });
});

describe('台本のコメントと CTA', () => {
  it('書き込みは owner・admin だけ。staff は読めるが PUT は 403 で何も変えない', async () => {
    const w = await insertWebinar({ accountId: null });
    const admin = await createStaff({ role: 'admin' });
    const comments = { comments: [{ atSeconds: 5, authorName: '司会', body: 'こんにちは' }] };
    const ctas = { ctas: [{ atSeconds: 60, kind: 'url', title: '資料', buttonLabel: '見る', url: 'https://example.test' }] };

    for (const [path, json] of [['comments', comments], ['ctas', ctas]] as const) {
      const denied = await call('PUT', `/api/webinars/${w.id}/${path}`, { bearer: member.apiKey, json });
      expect(denied.status).toBe(403);
      expect(denied.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
      expect((await call('GET', `/api/webinars/${w.id}/${path}`, { bearer: member.apiKey })).json().data).toEqual([]);
      expect((await call('PUT', `/api/webinars/${w.id}/${path}`, { json })).status).toBe(401);
      expect((await call('PUT', `/api/webinars/${w.id}/${path}`, { bearer: admin.apiKey, json })).json().data).toEqual({ count: 1 });
    }
    // 視聴者のコメントと分析は読み取りだけなので、staff も読める
    expect((await call('GET', `/api/webinars/${w.id}/analytics`, { bearer: member.apiKey })).status).toBe(200);
    expect((await call('GET', `/api/webinars/${w.id}/user-comments`, { bearer: member.apiKey })).status).toBe(200);
  });

  it('コメントを置き換え、1件でも不正なら何も書かない', async () => {
    const w = await insertWebinar({ accountId: null });
    const okRes = await call('PUT', `/api/webinars/${w.id}/comments`, {
      bearer: owner.apiKey,
      json: { comments: [{ atSeconds: -30, authorName: '司会', body: 'まもなく' }] },
    });
    expect(okRes.json()).toEqual({ success: true, data: { count: 1 } });
    const bad = await call('PUT', `/api/webinars/${w.id}/comments`, {
      bearer: owner.apiKey,
      json: { comments: [{ atSeconds: 1, authorName: 'a', body: 'b' }, { atSeconds: -4000, authorName: 'a', body: 'b' }] },
    });
    expect(bad.json()).toEqual({ success: false, error: 'invalid_comment' });
    const list = await call('GET', `/api/webinars/${w.id}/comments`, { bearer: owner.apiKey });
    expect(list.json().data).toEqual([{ id: expect.any(String), atSeconds: -30, authorName: '司会', body: 'まもなく' }]);
    expect((await call('PUT', `/api/webinars/${w.id}/comments`, { bearer: owner.apiKey, json: {} })).json().error).toBe('comments_required');
  });

  it('CTA はフォームの実在を確かめる', async () => {
    const w = await insertWebinar({ accountId: null });
    const formCta = { atSeconds: 60, kind: 'form', title: '診断', buttonLabel: '開く', formId: 'missing' };
    expect((await call('PUT', `/api/webinars/${w.id}/ctas`, { bearer: owner.apiKey, json: { ctas: [formCta] } })).json()).toEqual({
      success: false,
      error: 'form_not_found',
    });
    const urlCta = { atSeconds: 60, kind: 'url', title: '資料', buttonLabel: '見る', url: 'https://example.test', autoOpen: true };
    expect((await call('PUT', `/api/webinars/${w.id}/ctas`, { bearer: owner.apiKey, json: { ctas: [urlCta] } })).json().data).toEqual({ count: 1 });
    const list = (await call('GET', `/api/webinars/${w.id}/ctas`, { bearer: owner.apiKey })).json().data;
    expect(list[0]).toMatchObject({ kind: 'url', autoOpen: true, formId: null, url: 'https://example.test' });
    const tooMany = Array.from({ length: 21 }, () => urlCta);
    expect((await call('PUT', `/api/webinars/${w.id}/ctas`, { bearer: owner.apiKey, json: { ctas: tooMany } })).json().error).toBe('too_many_ctas');
  });
});

describe('集計と視聴者のコメント', () => {
  it('analytics は summary と participants を返す', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id, displayName: '花子' });
    const w = await insertWebinar({ accountId: account.id, durationSeconds: 1000 });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('r1', ${w.id}, ${friend.id}, 100, '2026-12-01T10:00:00.000+09:00')`);
    await testDb().run(sql`
      INSERT INTO webinar_viewers (id, webinar_id, friend_id, session_start_at, joined_at, last_position_seconds)
      VALUES ('v1', ${w.id}, ${friend.id}, 100, '2026-12-01T10:01:00.000+09:00', 950)`);
    await testDb().run(sql`
      INSERT INTO webinar_user_comments (id, webinar_id, friend_id, session_start_at, at_seconds, body, created_at)
      VALUES ('u1', ${w.id}, ${friend.id}, 100, 5, 'すごい', '2026-12-01T10:02:00.000+09:00')`);
    const res = await call('GET', `/api/webinars/${w.id}/analytics`, { bearer: member.apiKey });
    const data = res.json().data;
    expect(data.summary).toMatchObject({ reservations: 1, viewers: 1, registeredAndJoined: 1, watched5m: 1, watched15m: 1, completed: 1 });
    expect(data.participants[0]).toMatchObject({ friendName: '花子', latestWatchedSeconds: 950, maxWatchedSeconds: 950, registered: true });
    expect(data.daily).toEqual([{ date: '2026-12-01', reservations: 1, viewers: 1, ctaClicks: 0, formSubmissions: 0 }]);
    expect(data.dropoff).toEqual([{ bucketStart: 600, viewers: 1 }]);
    const comments = (await call('GET', `/api/webinars/${w.id}/user-comments`, { bearer: member.apiKey })).json().data;
    expect(comments).toEqual([
      { id: 'u1', friendId: friend.id, friendName: '花子', pictureUrl: null, sessionStartAt: 100, atSeconds: 5, body: 'すごい', createdAt: '2026-12-01T10:02:00.000+09:00' },
    ]);
  });
});

describe('動画のアップロードと公開', () => {
  async function upload(id: string, path: string, body: string, apiKey = owner.apiKey) {
    return call('PUT', `/api/webinars/${id}/assets/${path}`, { bearer: apiKey, body, headers: { 'content-type': 'application/octet-stream' } });
  }

  it('そろったリビジョンを公開に切り替え、公開中のリビジョンへの書き込みは 409', async () => {
    const w = await insertWebinar({ accountId: null, slug: 'vid' });
    expect((await upload(w.id, '1/master.m3u8', '#EXTM3U\n0/index.m3u8\n')).json()).toEqual({ success: true, key: 'webinars/vid/1/master.m3u8' });
    await upload(w.id, '1/0/index.m3u8', '#EXTM3U\nseg_1.ts\nseg_2.ts\n');
    await upload(w.id, '1/0/seg_1.ts', 'a');
    expect(testImages().objects.get('webinars/vid/1/0/seg_1.ts')?.httpMetadata.contentType).toBe('video/mp2t');

    const missing = await call('POST', `/api/webinars/${w.id}/video`, { bearer: owner.apiKey, json: { revision: '1', durationSeconds: 60 } });
    expect(missing.status).toBe(400);
    expect(missing.json().error).toContain('missing segments');

    await upload(w.id, '1/0/seg_2.ts', 'b');
    const promoted = await call('POST', `/api/webinars/${w.id}/video`, { bearer: owner.apiKey, json: { revision: '1', durationSeconds: 60.9 } });
    expect(promoted.json()).toEqual({ success: true, videoPrefix: 'webinars/vid/1' });
    const live = await upload(w.id, '1/0/seg_3.ts', 'c');
    expect(live.status).toBe(409);
    const row = await testDb().get<{ video_prefix: string; duration_seconds: number }>(sql`SELECT * FROM webinars WHERE id = ${w.id}`);
    expect(row).toMatchObject({ video_prefix: 'webinars/vid/1', duration_seconds: 60 });

    await upload(w.id, '2/master.m3u8', '#EXTM3U\n0/index.m3u8\n');
    await upload(w.id, '2/0/index.m3u8', '#EXTM3U\nseg_1.ts\n');
    await upload(w.id, '2/0/seg_1.ts', 'a');
    const replaced = await call('POST', `/api/webinars/${w.id}/video`, { bearer: owner.apiKey, json: { revision: '2', durationSeconds: 60 } });
    expect(replaced.json().warning).toContain('切り替わります');
  });

  it('拡張子・パス・リビジョンの誤りは 400、staff は 403', async () => {
    const w = await insertWebinar({ accountId: null, slug: 'vid2' });
    expect((await upload(w.id, '1/x.mp4', 'a')).json()).toEqual({ success: false, error: 'only .m3u8 and .ts may be uploaded' });
    expect((await upload(w.id, '1/%252e%252e/x.ts', 'a')).json()).toEqual({ success: false, error: 'bad path' });
    expect((await upload(w.id, 'abc/x.ts', 'a')).json()).toEqual({ success: false, error: 'revision must be digits' });
    expect((await upload(w.id, '1/x.ts', 'a', member.apiKey)).status).toBe(403);
    expect((await call('POST', `/api/webinars/${w.id}/video`, { bearer: owner.apiKey, json: { revision: '1', durationSeconds: 0 } })).status).toBe(400);
  });

  it('cookie のセッションでも CSRF つきなら書ける', async () => {
    const w = await insertWebinar({ accountId: null });
    const res = await call('PUT', `/api/webinars/${w.id}`, { ...cookieSession(owner.apiKey), json: { title: '新' } });
    expect(res.json().data.title).toBe('新');
  });
});
