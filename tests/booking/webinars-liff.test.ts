import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { signWebinarToken } from '../../src/server/webinars';
import { call, createLineAccount, flushWaitUntil, lineApi, testDb, testImages } from '../helpers';
import { count, freezeTime, insertWebinar, liffViewer, NOW_EPOCH, onceAt } from './webinars-fixtures';

afterEach(() => {
  vi.useRealTimers();
});

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

describe('LIFF の本人確認', () => {
  it('トークンが無ければ、ウェビナーが無くても 401 を先に返す', async () => {
    const res = await call('GET', '/api/liff/webinars/nope');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });

  it('draft のウェビナーは 404、ほかのアカウントの友だちは 403', async () => {
    const { account, token } = await liffViewer();
    const draft = await insertWebinar({ accountId: account.id, status: 'draft' });
    expect((await call('GET', `/api/liff/webinars/${draft.slug}`, auth(token))).json()).toEqual({ error: 'not_found' });
    const other = await insertWebinar({ accountId: (await createLineAccount()).id });
    const res = await call('GET', `/api/liff/webinars/${other.slug}`, auth(token));
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: 'friend_not_found' });
  });
});

describe('GET /api/liff/webinars/:slug', () => {
  it('未予約なら予約メニューを返し、選択画面を開いた記録を残す', async () => {
    freezeTime();
    const { account, token } = await liffViewer();
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(NOW_EPOCH + 3600)] });
    const res = await call('GET', `/api/liff/webinars/${w.slug}`, auth(token));
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({
      live: false,
      title: 'AI 活用ライブ',
      nextSessionAt: NOW_EPOCH + 3600,
      upcoming: [NOW_EPOCH + 3600],
      registeredSessionAt: null,
    });
    expect(await count('webinar_picker_opens')).toBe(1);
  });

  it('ライブ中でも予約していなければ再生トークンを出さず、開始 5 分以内なら今の回も選べる', async () => {
    freezeTime();
    const { account, token } = await liffViewer();
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(NOW_EPOCH - 60)] });
    const body = (await call('GET', `/api/liff/webinars/${w.slug}`, auth(token))).json();
    expect(body.live).toBe(false);
    expect(body.upcoming).toEqual([NOW_EPOCH - 60]);
    expect(body).not.toHaveProperty('playlistUrl');
  });

  it('予約済みのライブは再生 URL と台本を返し、視聴を記録して参加のタグを付ける', async () => {
    freezeTime();
    const { account, friend, token } = await liffViewer();
    const tagId = crypto.randomUUID();
    await testDb().run(sql`INSERT INTO tags (id, name, color) VALUES (${tagId}, '参加', '#000000')`);
    const start = NOW_EPOCH - 120;
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(start)], tagOnAttend: tagId });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-1', ${w.id}, ${friend.id}, ${start}, '2026-12-01T00:00:00.000+09:00')`);
    await testDb().run(sql`
      INSERT INTO webinar_comments (id, webinar_id, at_seconds, author_name, body, created_at)
      VALUES ('c1', ${w.id}, 10, '司会', 'ようこそ', 'x')`);
    const res = await call('GET', `/api/liff/webinars/${w.slug}`, auth(token));
    const body = res.json();
    expect(body).toMatchObject({ live: true, sessionStartAt: start, offsetSeconds: 120, registeredForThisSession: true });
    const token1 = await signWebinarToken('test-env-channel-secret', w.slug, start + 1800 + 3600);
    expect(body.playlistUrl).toBe(`/webinar-assets/${token1}/${w.slug}/master.m3u8`);
    expect(body.comments).toEqual([{ atSeconds: 10, authorName: '司会', body: 'ようこそ' }]);
    await flushWaitUntil();
    expect(await count('webinar_viewers')).toBe(1);
    expect(await count('friend_tags', `tag_id = '${tagId}'`)).toBe(1);
  });

  it('予約した回が終わっていれば、専用リンクで見逃し再生を返す', async () => {
    freezeTime();
    const { account, friend, token } = await liffViewer();
    const start = NOW_EPOCH - 7200;
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(start)] });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-1', ${w.id}, ${friend.id}, ${start}, 'x')`);
    const body = (await call('GET', `/api/liff/webinars/${w.slug}?sessionStartAt=${start}`, auth(token))).json();
    expect(body).toMatchObject({ live: true, replay: true, offsetSeconds: 0, sessionStartAt: start, registeredSessionAt: null });
  });

  it('次の回を予約していて開始 10 分前なら待機ルーム', async () => {
    freezeTime();
    const { account, friend, token } = await liffViewer();
    const start = NOW_EPOCH + 300;
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(start)] });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-1', ${w.id}, ${friend.id}, ${start}, 'x')`);
    const body = (await call('GET', `/api/liff/webinars/${w.slug}`, auth(token))).json();
    expect(body).toEqual({ live: false, waiting: true, title: 'AI 活用ライブ', nextSessionAt: start, offsetSeconds: -300, comments: [] });
  });
});

describe('POST /api/liff/webinars/:slug/register', () => {
  it('未来の回を予約し、受付確認を1通だけ sendAndLog で送る（予約し直しは成功で送らない）', async () => {
    freezeTime();
    const { account, friend, token } = await liffViewer();
    const start = NOW_EPOCH + 3600;
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(start)] });
    const first = await call('POST', `/api/liff/webinars/${w.slug}/register`, { ...auth(token), json: { sessionStartAt: start } });
    expect(first.json()).toEqual({ ok: true, sessionStartAt: start, created: true });
    const again = await call('POST', `/api/liff/webinars/${w.slug}/register`, { ...auth(token), json: { sessionStartAt: start } });
    expect(again.json()).toEqual({ ok: true, sessionStartAt: start, created: false });
    await flushWaitUntil();
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(pushes[0]!.json().messages[0].text).toContain(
      `https://liff.line.me/2000000001-abcdEFGH/?page=webinar&slug=${w.slug}&sessionStartAt=${start}`,
    );
    expect(await count('messages_log', `friend_id = '${friend.id}' AND source = 'webinar' AND delivery_type = 'push'`)).toBe(1);
  });

  it('スケジュールに無い回は 400 invalid_session', async () => {
    freezeTime();
    const { account, token } = await liffViewer();
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(NOW_EPOCH + 3600)] });
    const res = await call('POST', `/api/liff/webinars/${w.slug}/register`, { ...auth(token), json: { sessionStartAt: NOW_EPOCH + 1 } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_session' });
  });
});

describe('視聴中の記録', () => {
  async function liveSetup() {
    freezeTime();
    const viewer = await liffViewer();
    const start = NOW_EPOCH - 600;
    const w = await insertWebinar({ accountId: viewer.account.id, schedule: [onceAt(start)], durationSeconds: 1800 });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-1', ${w.id}, ${viewer.friend.id}, ${start}, 'x')`);
    await testDb().run(sql`
      INSERT INTO webinar_viewers (id, webinar_id, friend_id, session_start_at, joined_at) VALUES ('v1', ${w.id}, ${viewer.friend.id}, ${start}, 'x')`);
    return { ...viewer, w, start };
  }

  it('heartbeat は位置を進め、5 分のマイルを積む。長さ + 60 秒を超えたら 422', async () => {
    const { w, start, token } = await liveSetup();
    const res = await call('POST', `/api/liff/webinars/${w.slug}/heartbeat`, { ...auth(token), json: { sessionStartAt: start, positionSeconds: 400 } });
    expect(res.json()).toEqual({ ok: true });
    await flushWaitUntil();
    expect(await count('webinar_viewers', 'last_position_seconds = 400')).toBe(1);
    expect(await count('engagement_events', "event_type = 'webinar_watch_5m'")).toBe(1);
    const bad = await call('POST', `/api/liff/webinars/${w.slug}/heartbeat`, { ...auth(token), json: { sessionStartAt: start, positionSeconds: 1861 } });
    expect(bad.status).toBe(422);
    expect(bad.json()).toEqual({ error: 'invalid_body' });
  });

  it('comments は今の回だけ受け、ほかの回は 409 not_live、空の本文は 422', async () => {
    const { w, start, token } = await liveSetup();
    const okRes = await call('POST', `/api/liff/webinars/${w.slug}/comments`, { ...auth(token), json: { sessionStartAt: start, atSeconds: 600, body: ' こんにちは ' } });
    expect(okRes.json()).toEqual({ ok: true });
    const wrong = await call('POST', `/api/liff/webinars/${w.slug}/comments`, { ...auth(token), json: { sessionStartAt: start + 1, atSeconds: 1, body: 'x' } });
    expect(wrong.status).toBe(409);
    const empty = await call('POST', `/api/liff/webinars/${w.slug}/comments`, { ...auth(token), json: { sessionStartAt: start, atSeconds: 1, body: ' ' } });
    expect(empty.status).toBe(422);
    expect(await count('webinar_user_comments', "body = 'こんにちは'")).toBe(1);
  });

  it('cta-click はクリックとファネルとマイルを残し、無い ctaId は 422', async () => {
    const { w, start, token } = await liveSetup();
    const res = await call('POST', `/api/liff/webinars/${w.slug}/cta-click`, { ...auth(token), json: { sessionStartAt: start } });
    expect(res.json()).toEqual({ ok: true });
    await flushWaitUntil();
    expect(await count('webinar_viewers', 'cta_clicked_at IS NOT NULL')).toBe(1);
    expect(await count('webinar_funnel_events', "event_type = 'cta_click'")).toBe(1);
    expect(await count('engagement_events', "event_type = 'webinar_cta_clicked'")).toBe(1);
    const bad = await call('POST', `/api/liff/webinars/${w.slug}/cta-click`, { ...auth(token), json: { sessionStartAt: start, ctaId: 'nope' } });
    expect(bad.json()).toEqual({ error: 'invalid_cta' });
  });

  it('funnel-event は予約した回だけ。同じ段階は1件、未予約は 409、項目名の誤りは 422', async () => {
    const { w, start, token } = await liveSetup();
    for (let i = 0; i < 2; i++) {
      const res = await call('POST', `/api/liff/webinars/${w.slug}/funnel-event`, { ...auth(token), json: { sessionStartAt: start, eventType: 'form_start' } });
      expect(res.json()).toEqual({ ok: true });
    }
    expect(await count('webinar_funnel_events', "event_type = 'form_start'")).toBe(1);
    const unregistered = await call('POST', `/api/liff/webinars/${w.slug}/funnel-event`, { ...auth(token), json: { sessionStartAt: start + 5, eventType: 'form_start' } });
    expect(unregistered.json()).toEqual({ error: 'not_registered' });
    const badField = await call('POST', `/api/liff/webinars/${w.slug}/funnel-event`, {
      ...auth(token),
      json: { sessionStartAt: start, eventType: 'field_complete', fieldName: 'a-b' },
    });
    expect(badField.json()).toEqual({ error: 'invalid_field_name' });
  });
});

describe('GET /webinar-assets/:token/:slug/*', () => {
  async function setup(durationSeconds = 1800) {
    freezeTime();
    const w = await insertWebinar({ accountId: null, slug: 'hls-demo', videoPrefix: 'webinars/hls-demo/1', durationSeconds });
    await testImages().put('webinars/hls-demo/1/master.m3u8', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n0/index.m3u8\n');
    await testImages().put('webinars/hls-demo/1/0/seg_1.ts', 'TS');
    return w;
  }

  it('期限内のトークンで R2 の中身を返す（セグメントは 1 年の immutable）', async () => {
    await setup();
    const token = await signWebinarToken('test-env-channel-secret', 'hls-demo', NOW_EPOCH + 60);
    const res = await call('GET', `/webinar-assets/${token}/hls-demo/0/seg_1.ts`);
    expect(res.status).toBe(200);
    expect(res.text).toBe('TS');
    expect(res.headers.get('content-type')).toBe('video/mp2t');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('期限切れと書き換えたトークンは 403', async () => {
    await setup();
    const expired = await signWebinarToken('test-env-channel-secret', 'hls-demo', NOW_EPOCH - 1);
    expect((await call('GET', `/webinar-assets/${expired}/hls-demo/master.m3u8`)).status).toBe(403);
    const valid = await signWebinarToken('test-env-channel-secret', 'hls-demo', NOW_EPOCH + 60);
    const tampered = `${NOW_EPOCH + 999999}.${valid.split('.')[1]}`;
    const res = await call('GET', `/webinar-assets/${tampered}/hls-demo/master.m3u8`);
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    const otherSlug = await signWebinarToken('test-env-channel-secret', 'other', NOW_EPOCH + 60);
    expect((await call('GET', `/webinar-assets/${otherSlug}/hls-demo/master.m3u8`)).status).toBe(403);
  });

  it('?at= 付きの master に EXT-X-START を差し込み、variant にも at を伝える。範囲の外は 400', async () => {
    await setup();
    const token = await signWebinarToken('test-env-channel-secret', 'hls-demo', NOW_EPOCH + 60);
    const res = await call('GET', `/webinar-assets/${token}/hls-demo/master.m3u8?at=125`);
    expect(res.status).toBe(200);
    expect(res.text.split('\n')).toEqual(['#EXTM3U', '#EXT-X-START:TIME-OFFSET=125,PRECISE=YES', '#EXT-X-STREAM-INF:BANDWIDTH=1', '0/index.m3u8?at=125', '']);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await call('GET', `/webinar-assets/${token}/hls-demo/master.m3u8?at=99999`)).json()).toEqual({ error: 'bad_at' });
  });

  it('.. を含むパスは 400 bad_path', async () => {
    await setup();
    const token = await signWebinarToken('test-env-channel-secret', 'hls-demo', NOW_EPOCH + 60);
    const res = await call('GET', `/webinar-assets/${token}/hls-demo/0/%2E%2E%2F%2E%2E%2Fx.ts`);
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ error: 'bad_path' });
  });
});
