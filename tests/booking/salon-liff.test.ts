import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, flushWaitUntil, lineApi, testDb } from '../helpers';
import { mockGoogle, mockLiffTokens } from './helpers';
import {
  ID_TOKEN,
  LIFF_ID,
  insertBooking,
  insertMenu,
  jstDay,
  jstToUtc,
  rows,
  salonFixture,
  type SalonFixture,
} from './salon-fixtures';

let f: SalonFixture;

beforeEach(async () => {
  f = await salonFixture();
  mockLiffTokens({ [ID_TOKEN]: f.friend.lineUserId });
});

const auth = { Authorization: `Bearer ${ID_TOKEN}` };

describe('GET /api/liff/booking/menus', () => {
  it('公開中で未削除のメニューを並び順で返す', async () => {
    await testDb().run(sql`UPDATE menus SET is_active = 0 WHERE id = ${await insertMenu(f.account.id)}`);
    const res = await call('GET', `/api/liff/booking/menus?liffId=${LIFF_ID}`);
    expect(res.status).toBe(200);
    expect(res.json().menus.map((m: { id: string }) => m.id)).toEqual([f.menuId]);
    expect(res.json().menus[0]).toMatchObject({ duration_minutes: 60, base_price: 5000, buffer_after_minutes: 0 });
  });

  it('liffId が合わなければ 404 unknown_liff', async () => {
    const res = await call('GET', '/api/liff/booking/menus?liffId=nope');
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ error: 'unknown_liff' });
  });
});

describe('GET /api/liff/booking/menus/:id/staff', () => {
  it('提供するスタッフと料金を返す', async () => {
    const res = await call('GET', `/api/liff/booking/menus/${f.menuId}/staff?liffId=${LIFF_ID}`);
    expect(res.status).toBe(200);
    expect(res.json().staff).toEqual([expect.objectContaining({ id: f.staffId, price: 5000, duration_minutes: 60 })]);
  });

  it('liffId が無ければ 404', async () => {
    expect((await call('GET', `/api/liff/booking/menus/${f.menuId}/staff`)).status).toBe(404);
  });
});

describe('GET /api/liff/booking/availability', () => {
  it('30 分刻みの枠を返し、Google の接続が無いスタッフは configured=false', async () => {
    const day = jstDay(1);
    const res = await call('GET', `/api/liff/booking/availability?liffId=${LIFF_ID}&menu_id=${f.menuId}&from=${day}&to=${day}`);
    expect(res.status).toBe(200);
    const body = res.json();
    expect(body.by_staff[0].slots[0]).toEqual({ date: day, start: '09:00', end: '10:00' });
    expect(body.by_staff[0].slots.at(-1)).toEqual({ date: day, start: '17:00', end: '18:00' });
    expect(body.calendar_sync).toEqual([{ staff_id: f.staffId, configured: false, ok: true }]);
  });

  it('既存の予約の時間は枠から外す', async () => {
    const day = jstDay(1);
    await insertBooking(f, { status: 'confirmed', startsAt: jstToUtc(day, '10:00') });
    const res = await call('GET', `/api/liff/booking/availability?liffId=${LIFF_ID}&menu_id=${f.menuId}&from=${day}&to=${day}`);
    const starts = res.json().by_staff[0].slots.map((s: { start: string }) => s.start);
    expect(starts).not.toContain('10:00');
    expect(starts).not.toContain('09:30');
    expect(starts).toContain('11:00');
  });

  it('Google の FreeBusy が失敗したスタッフは枠を空にする（fail closed）', async () => {
    const google = mockGoogle();
    google.on('POST', '/calendar/v3/freeBusy', { status: 500, json: {} });
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, access_token, auth_type, is_active)
      VALUES (${crypto.randomUUID()}, 'cal@example.test', ${f.account.id}, ${f.staffId}, 'legacy-plain-token', 'api_key', 1)`);
    const day = jstDay(1);
    const res = await call('GET', `/api/liff/booking/availability?liffId=${LIFF_ID}&menu_id=${f.menuId}&from=${day}&to=${day}`);
    expect(res.json().by_staff[0].slots).toEqual([]);
    expect(res.json().calendar_sync[0]).toEqual({ staff_id: f.staffId, configured: true, ok: false, error: 'unavailable' });
  });

  it('必須の query が無ければ 400、29 日以上は range_too_wide', async () => {
    expect((await call('GET', `/api/liff/booking/availability?liffId=${LIFF_ID}&menu_id=${f.menuId}`)).json()).toEqual({ error: 'missing_params' });
    const res = await call('GET', `/api/liff/booking/availability?liffId=${LIFF_ID}&menu_id=${f.menuId}&from=2026-01-01&to=2026-02-15`);
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ error: 'range_too_wide' });
  });
});

describe('POST /api/liff/booking/requests', () => {
  const startsAt = () => jstToUtc(jstDay(1), '11:00');
  const request = (key = 'idem-1', body: Record<string, unknown> = {}) =>
    call('POST', `/api/liff/booking/requests?liffId=${LIFF_ID}`, {
      headers: { ...auth, 'Idempotency-Key': key },
      json: { menu_id: f.menuId, staff_id: f.staffId, starts_at: startsAt(), customer_note: 'よろしく', ...body },
    });

  it('requested で作り、受付を push して messages_log に残し、マイルを積む', async () => {
    const res = await request();
    expect(res.status).toBe(201);
    const { booking_id: bookingId, status } = res.json();
    expect(status).toBe('requested');
    await flushWaitUntil();
    const [row] = await rows<{ status: string; customer_note: string; price_at_booking: number }>(sql`SELECT * FROM bookings WHERE id = ${bookingId}`);
    expect(row).toMatchObject({ status: 'requested', customer_note: 'よろしく', price_at_booking: 5000 });
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers.authorization).toBe(`Bearer ${f.account.channelAccessToken}`);
    expect(pushes[0]!.json().messages[0].text).toContain('予約リクエストを受け付けました。');
    const logs = await rows<{ source: string; line_account_id: string }>(sql`SELECT source, line_account_id FROM messages_log`);
    expect(logs).toEqual([{ source: 'booking', line_account_id: f.account.id }]);
    const events = await rows<{ event_type: string; source_event_id: string }>(sql`SELECT event_type, source_event_id FROM engagement_events`);
    expect(events).toEqual([expect.objectContaining({ event_type: 'booking_created', source_event_id: bookingId })]);
  });

  it('メニューの自動タグを付ける', async () => {
    const tagId = crypto.randomUUID();
    await testDb().run(sql`INSERT INTO tags (id, name) VALUES (${tagId}, '予約者')`);
    await testDb().run(sql`UPDATE menus SET auto_tag_id = ${tagId} WHERE id = ${f.menuId}`);
    expect((await request()).status).toBe(201);
    await flushWaitUntil();
    expect(await rows(sql`SELECT tag_id FROM friend_tags WHERE friend_id = ${f.friend.id}`)).toEqual([{ tag_id: tagId }]);
  });

  it('同じ Idempotency-Key の再送は保存した応答を返し、予約を増やさない', async () => {
    const first = await request('same-key');
    const second = await request('same-key');
    expect(second.status).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(await rows(sql`SELECT id FROM bookings`)).toHaveLength(1);
  });

  it('重なる枠は slot_not_available（空き枠の再計算で弾く）', async () => {
    await insertBooking(f, { status: 'confirmed', startsAt: startsAt() });
    const res = await request();
    expect(res.status).toBe(422);
    expect(res.json()).toEqual({ error: 'slot_not_available' });
  });

  it('ID トークンが無ければ 401、Idempotency-Key が無ければ 400', async () => {
    const noToken = await call('POST', `/api/liff/booking/requests?liffId=${LIFF_ID}`, {
      headers: { 'Idempotency-Key': 'k' },
      json: { menu_id: f.menuId, staff_id: f.staffId, starts_at: startsAt() },
    });
    expect(noToken.status).toBe(401);
    expect(noToken.json()).toEqual({ error: 'unauthorized' });
    const noKey = await call('POST', `/api/liff/booking/requests?liffId=${LIFF_ID}`, { headers: auth, json: {} });
    expect(noKey.status).toBe(400);
    expect(noKey.json()).toEqual({ error: 'missing_idempotency_key' });
  });

  it('入力の誤り: 必須が欠けると 400、過去は 422、ブロック中は 403', async () => {
    expect((await request('k1', { staff_id: undefined })).json()).toEqual({ error: 'missing_params' });
    expect((await request('k2', { starts_at: '2020-01-01T00:00:00Z' })).json()).toEqual({ error: 'past_datetime' });
    expect((await request('k3', { starts_at: 'nope' })).json()).toEqual({ error: 'invalid_starts_at' });
    await testDb().run(sql`UPDATE friends SET is_following = 0 WHERE id = ${f.friend.id}`);
    const blocked = await request('k4');
    expect(blocked.status).toBe(403);
    expect(blocked.json()).toEqual({ error: 'cannot_book' });
  });

  it('別のアカウントの友だちは friend_not_found', async () => {
    await testDb().run(sql`UPDATE friends SET line_account_id = NULL WHERE id = ${f.friend.id}`);
    const res = await request('k5');
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ error: 'friend_not_found' });
  });
});

describe('GET /api/liff/booking/me', () => {
  it('これからの予約と過去の予約を分けて返す', async () => {
    const upcoming = await insertBooking(f, { status: 'confirmed', startsAt: jstToUtc(jstDay(3), '10:00') });
    const past = await insertBooking(f, { status: 'completed', startsAt: jstToUtc(jstDay(-3), '10:00') });
    const res = await call('GET', `/api/liff/booking/me?liffId=${LIFF_ID}`, { headers: auth });
    expect(res.status).toBe(200);
    expect(res.json().upcoming.map((b: { id: string }) => b.id)).toEqual([upcoming]);
    expect(res.json().past.map((b: { id: string }) => b.id)).toEqual([past]);
  });

  it('ID トークンが無ければ 401', async () => {
    expect((await call('GET', `/api/liff/booking/me?liffId=${LIFF_ID}`)).status).toBe(401);
  });

  it('友だちが居なければ空の配列', async () => {
    mockLiffTokens({ other: 'U0000000000000000000000000000ffff' });
    const res = await call('GET', `/api/liff/booking/me?liffId=${LIFF_ID}`, { headers: { Authorization: 'Bearer other' } });
    expect(res.json()).toEqual({ upcoming: [], past: [] });
  });
});

describe('GET /book', () => {
  it('/?page=book へ 302', async () => {
    const res = await call('GET', '/book');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?page=book');
  });
});
