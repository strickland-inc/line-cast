import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createLineAccount, flushWaitUntil, lineApi, testDb } from '../helpers';
import { mockGoogle } from './helpers';
import { adminPath, insertBooking, insertMenu, insertSalonStaff, jstDay, jstToUtc, rows, salonFixture, type SalonFixture } from './salon-fixtures';

let f: SalonFixture;
let key: string;

beforeEach(async () => {
  f = await salonFixture();
  key = f.member.apiKey;
});

const path = (p: string) => adminPath(p, f.account.id);

describe('アカウントの確認（全ルート共通）', () => {
  const cases: Array<[string, string]> = [
    ['GET', '/api/booking/admin/menus'],
    ['POST', '/api/booking/admin/menus'],
    ['GET', '/api/booking/admin/staff'],
    ['GET', '/api/booking/admin/requests'],
    ['GET', '/api/booking/admin/pending-count'],
    ['GET', '/api/booking/admin/availability'],
    ['POST', '/api/booking/admin/bookings'],
  ];

  it.each(cases)('%s %s: 認証なしは 401', async (method, p) => {
    const res = await call(method, path(p), method === 'GET' ? {} : { json: {} });
    expect(res.status).toBe(401);
  });

  it.each(cases)('%s %s: account_id が無ければ 400 missing_account_id', async (method, p) => {
    const res = await call(method, p, method === 'GET' ? { bearer: key } : { bearer: key, json: {} });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ error: 'missing_account_id' });
  });

  it.each(cases)('%s %s: 無いアカウントは 403 account_forbidden', async (method, p) => {
    const res = await call(method, adminPath(p, 'no-such-account'), method === 'GET' ? { bearer: key } : { bearer: key, json: {} });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: 'account_forbidden' });
  });

  it('cookie で変更系を呼ぶときは CSRF を確かめる', async () => {
    const ok = await call('POST', path('/api/booking/admin/staff'), { ...cookieSession(key), json: { name: 'a', display_name: 'A' } });
    expect(ok.status).toBe(201);
    const ng = await call('POST', path('/api/booking/admin/staff'), { cookies: { lh_admin_session: key }, json: { name: 'a', display_name: 'A' } });
    expect(ng.status).toBe(403);
  });
});

describe('メニュー', () => {
  it('作成・一覧・更新・論理削除', async () => {
    const created = await call('POST', path('/api/booking/admin/menus'), {
      bearer: key,
      json: { name: 'カラー', duration_minutes: 90, base_price: 8000, buffer_after_minutes: 15 },
    });
    expect(created.status).toBe(201);
    const id = created.json().id;
    const list = await call('GET', path('/api/booking/admin/menus'), { bearer: key });
    expect(list.json().menus.map((m: { id: string }) => m.id)).toContain(id);

    const tagId = crypto.randomUUID();
    await testDb().run(sql`INSERT INTO tags (id, name) VALUES (${tagId}, 'カラー客')`);
    await testDb().run(sql`UPDATE menus SET auto_tag_id = ${tagId} WHERE id = ${id}`);
    // auto_tag_id を送らない PUT は、既存の自動タグを消さない
    const put = await call('PUT', path(`/api/booking/admin/menus/${id}`), {
      bearer: key,
      json: { name: 'カラー2', duration_minutes: 60, base_price: 7000, is_active: false },
    });
    expect(put.json()).toEqual({ ok: true });
    const [row] = await rows(sql`SELECT name, is_active, auto_tag_id FROM menus WHERE id = ${id}`);
    expect(row).toEqual({ name: 'カラー2', is_active: 0, auto_tag_id: tagId });

    expect((await call('DELETE', path(`/api/booking/admin/menus/${id}`), { bearer: key })).json()).toEqual({ ok: true });
    const after = await call('GET', path('/api/booking/admin/menus'), { bearer: key });
    expect(after.json().menus.map((m: { id: string }) => m.id)).not.toContain(id);
  });

  it('無いタグは 400 tag_not_found、必須が欠けると 400 missing_params', async () => {
    const bad = await call('POST', path('/api/booking/admin/menus'), {
      bearer: key,
      json: { name: 'x', duration_minutes: 30, base_price: 1, auto_tag_id: 'nope' },
    });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ error: 'tag_not_found' });
    expect((await call('POST', path('/api/booking/admin/menus'), { bearer: key, json: { name: 'x' } })).json()).toEqual({ error: 'missing_params' });
  });

  it('GET /menus/:id/staff は LIFF 版と同じ形', async () => {
    const res = await call('GET', path(`/api/booking/admin/menus/${f.menuId}/staff`), { bearer: key });
    expect(res.json().staff[0]).toMatchObject({ id: f.staffId, price: 5000 });
  });

  it('別のアカウントのメニューは更新しない', async () => {
    const other = await createLineAccount();
    const otherMenu = await insertMenu(other.id);
    await call('PUT', path(`/api/booking/admin/menus/${otherMenu}`), { bearer: key, json: { name: '乗っ取り', duration_minutes: 1, base_price: 1 } });
    const [row] = await rows<{ name: string }>(sql`SELECT name FROM menus WHERE id = ${otherMenu}`);
    expect(row!.name).not.toBe('乗っ取り');
  });
});

describe('スタッフ', () => {
  it('作成・一覧（has_working_hours つき）・更新・論理削除', async () => {
    const created = await call('POST', path('/api/booking/admin/staff'), { bearer: key, json: { name: 'b', display_name: 'B', is_designation_optional: true } });
    const id = created.json().id;
    const list = (await call('GET', path('/api/booking/admin/staff'), { bearer: key })).json().staff;
    expect(list.find((s: { id: string }) => s.id === f.staffId).has_working_hours).toBe(1);
    expect(list.find((s: { id: string }) => s.id === id)).toMatchObject({ has_working_hours: 0, is_designation_optional: 1 });
    expect((await call('PUT', path(`/api/booking/admin/staff/${id}`), { bearer: key, json: { name: 'b', display_name: 'B2', is_active: false } })).json()).toEqual({ ok: true });
    expect((await call('DELETE', path(`/api/booking/admin/staff/${id}`), { bearer: key })).json()).toEqual({ ok: true });
    const after = (await call('GET', path('/api/booking/admin/staff'), { bearer: key })).json().staff;
    expect(after.map((s: { id: string }) => s.id)).toEqual([f.staffId]);
  });

  it('必須が欠けると 400', async () => {
    expect((await call('POST', path('/api/booking/admin/staff'), { bearer: key, json: { name: 'b' } })).status).toBe(400);
  });

  it('提供表の取得と総入れ替え。別のアカウントのメニューは捨てる', async () => {
    const menu2 = await insertMenu(f.account.id);
    const foreign = await insertMenu((await createLineAccount()).id);
    const put = await call('PUT', path(`/api/booking/admin/staff/${f.staffId}/menus`), {
      bearer: key,
      json: { menus: [{ menu_id: menu2, is_offered: true, override_price: 9000 }, { menu_id: foreign, is_offered: true }] },
    });
    expect(put.json()).toEqual({ ok: true });
    const matrix = (await call('GET', path(`/api/booking/admin/staff/${f.staffId}/menus`), { bearer: key })).json().matrix;
    expect(matrix).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ menu_id: f.menuId, is_offered: 0 }),
        expect.objectContaining({ menu_id: menu2, is_offered: 1, override_price: 9000 }),
      ]),
    );
    expect(await rows(sql`SELECT menu_id FROM staff_menus WHERE menu_id = ${foreign}`)).toEqual([]);
  });

  it('別のアカウントのスタッフは 404 staff_not_found_in_account', async () => {
    const other = await createLineAccount();
    const foreignStaff = await insertSalonStaff(other.id);
    const res = await call('GET', path(`/api/booking/admin/staff/${foreignStaff}/menus`), { bearer: key });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ error: 'staff_not_found_in_account' });
  });

  it('曜日の受付時間の総入れ替えと検査', async () => {
    const p = path(`/api/booking/admin/staff/${f.staffId}/availability-rules`);
    const ok = await call('PUT', p, { bearer: key, json: { rules: [{ weekday: 1, start_time: '10:00', end_time: '19:00' }] } });
    expect(ok.json()).toEqual({ ok: true, count: 1 });
    expect((await call('GET', p, { bearer: key })).json().rules).toEqual([expect.objectContaining({ weekday: 1, start_time: '10:00', end_time: '19:00' })]);
    expect((await call('PUT', p, { bearer: key, json: { rules: 'x' } })).json()).toEqual({ error: 'invalid_rules' });
    expect((await call('PUT', p, { bearer: key, json: { rules: [{ weekday: 7, start_time: '10:00', end_time: '11:00' }] } })).json()).toEqual({ error: 'invalid_weekday' });
    const dup = [{ weekday: 1, start_time: '10:00', end_time: '11:00' }, { weekday: 1, start_time: '12:00', end_time: '13:00' }];
    expect((await call('PUT', p, { bearer: key, json: { rules: dup } })).json()).toEqual({ error: 'duplicate_weekday' });
    expect((await call('PUT', p, { bearer: key, json: { rules: [{ weekday: 2, start_time: '12:00', end_time: '11:00' }] } })).json()).toEqual({ error: 'invalid_time_range' });
  });
});

describe('シフト', () => {
  it('upsert・期間の絞り込み・削除', async () => {
    const p = path(`/api/booking/admin/staff/${f.staffId}/shifts`);
    expect((await call('PUT', p, { bearer: key, json: { shifts: [{ work_date: '2030-01-01', start_time: '10:00', end_time: '15:00' }] } })).json()).toEqual({ ok: true, count: 1 });
    await call('PUT', p, { bearer: key, json: { shifts: [{ work_date: '2030-01-01', start_time: '11:00', end_time: '16:00' }] } });
    const list = (await call('GET', `${p}&from=2030-01-01&to=2030-01-31`, { bearer: key })).json().shifts;
    expect(list).toEqual([expect.objectContaining({ work_date: '2030-01-01', start_time: '11:00' })]);
    const del = await call('DELETE', path(`/api/booking/admin/staff/${f.staffId}/shifts/${list[0].id}`), { bearer: key });
    expect(del.json()).toEqual({ ok: true });
    expect((await call('GET', p, { bearer: key })).json().shifts).toEqual([]);
  });

  it('形の誤りは 422', async () => {
    const p = path(`/api/booking/admin/staff/${f.staffId}/shifts`);
    expect((await call('PUT', p, { bearer: key, json: { shifts: [{ work_date: 'x' }] } })).status).toBe(422);
  });

  it('週の型から作る。inserted は試みた件数', async () => {
    const p = path(`/api/booking/admin/staff/${f.staffId}/shifts/generate`);
    const tpl = { sun: null, mon: { start: '10:00', end: '18:00' }, tue: null, wed: null, thu: null, fri: null, sat: { start: '09:00', end: '12:00' } };
    // 2030-01-06 は日曜
    const res = await call('POST', p, { bearer: key, json: { from_date: '2030-01-06', weeks: 2, weekly_template: tpl } });
    expect(res.json()).toEqual({ inserted: 4 });
    expect(await rows(sql`SELECT work_date FROM staff_shifts WHERE staff_id = ${f.staffId} ORDER BY work_date`)).toEqual([
      { work_date: '2030-01-07' },
      { work_date: '2030-01-12' },
      { work_date: '2030-01-14' },
      { work_date: '2030-01-19' },
    ]);
    expect((await call('POST', p, { bearer: key, json: { weeks: 1 } })).json()).toEqual({ error: 'missing_params' });
  });
});

describe('代理予約 POST /api/booking/admin/bookings', () => {
  it('confirmed で作り、リマインダを作り、確定を push する', async () => {
    const startsAt = jstToUtc(jstDay(3), '13:00');
    const res = await call('POST', path('/api/booking/admin/bookings'), {
      bearer: key,
      json: { friend_id: f.friend.id, menu_id: f.menuId, staff_id: f.staffId, starts_at: startsAt },
    });
    expect(res.status).toBe(201);
    expect(res.json()).toMatchObject({ status: 'confirmed', calendar_sync: 'not_configured' });
    await flushWaitUntil();
    expect(await rows(sql`SELECT kind FROM booking_reminders ORDER BY kind`)).toEqual([{ kind: 'day_before' }, { kind: 'hours_before' }]);
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toContain('予約が確定しました。');
  });

  it('Google の接続があれば予定を作り synced を返す', async () => {
    const google = mockGoogle().calendarDefaults();
    google.on('POST', /\/calendar\/v3\/calendars\/[^/]+\/events$/, { json: { id: 'evt1' } });
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, access_token, auth_type, is_active)
      VALUES (${crypto.randomUUID()}, 'cal@example.test', ${f.account.id}, ${f.staffId}, 'plain-access', 'api_key', 1)`);
    const res = await call('POST', path('/api/booking/admin/bookings'), {
      bearer: key,
      json: { friend_id: f.friend.id, menu_id: f.menuId, staff_id: f.staffId, starts_at: jstToUtc(jstDay(3), '14:00') },
    });
    expect(res.json().calendar_sync).toBe('synced');
    const [row] = await rows(sql`SELECT external_event_id, external_calendar_id FROM bookings WHERE id = ${res.json().booking_id}`);
    expect(row).toEqual({ external_event_id: 'evt1', external_calendar_id: 'cal@example.test' });
  });

  it('入力の誤り', async () => {
    const p = path('/api/booking/admin/bookings');
    expect((await call('POST', p, { bearer: key, json: { friend_id: f.friend.id } })).json()).toEqual({ error: 'missing_params' });
    const base = { friend_id: f.friend.id, menu_id: f.menuId, staff_id: f.staffId, starts_at: jstToUtc(jstDay(3), '13:00') };
    expect((await call('POST', p, { bearer: key, json: { ...base, friend_id: 'nope' } })).json()).toEqual({ error: 'friend_not_found' });
    expect((await call('POST', p, { bearer: key, json: { ...base, staff_id: 'nope' } })).json()).toEqual({ error: 'staff_not_found' });
    expect((await call('POST', p, { bearer: key, json: { ...base, starts_at: jstToUtc(jstDay(3), '20:00') } })).json()).toEqual({ error: 'slot_not_available' });
  });
});

describe('予約の一覧と状態', () => {
  it('一覧は既定で requested、all で全件', async () => {
    const requested = await insertBooking(f);
    await insertBooking(f, { status: 'confirmed', startsAt: jstToUtc(jstDay(4), '10:00') });
    const def = (await call('GET', path('/api/booking/admin/requests'), { bearer: key })).json().requests;
    expect(def.map((b: { id: string }) => b.id)).toEqual([requested]);
    expect(def[0]).toMatchObject({ menu_name: expect.any(String), staff_name: expect.any(String), friend_name: f.friend.displayName });
    expect((await call('GET', path('/api/booking/admin/requests?status=all'), { bearer: key })).json().requests).toHaveLength(2);
    expect((await call('GET', path('/api/booking/admin/pending-count'), { bearer: key })).json()).toEqual({ count: 1 });
  });

  it('approve で confirmed にしてリマインダと通知、遷移できない操作は 409', async () => {
    const id = await insertBooking(f);
    const res = await call('PATCH', path(`/api/booking/admin/requests/${id}`), { bearer: key, json: { action: 'approve' } });
    expect(res.json()).toEqual({ status: 'confirmed' });
    await flushWaitUntil();
    expect(await rows(sql`SELECT status FROM booking_reminders WHERE booking_id = ${id}`)).toHaveLength(2);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
    const again = await call('PATCH', path(`/api/booking/admin/requests/${id}`), { bearer: key, json: { action: 'approve' } });
    expect(again.status).toBe(409);
    expect(again.json()).toEqual({ error: 'invalid_transition' });

    const cancel = await call('PATCH', path(`/api/booking/admin/requests/${id}`), { bearer: key, json: { action: 'cancel' } });
    expect(cancel.json()).toEqual({ status: 'cancelled' });
    await flushWaitUntil();
    expect(await rows(sql`SELECT DISTINCT status FROM booking_reminders WHERE booking_id = ${id}`)).toEqual([{ status: 'cancelled' }]);
  });

  it('reject は通知を送る。無い予約は 404、不正な action は 409', async () => {
    const id = await insertBooking(f);
    expect((await call('PATCH', path(`/api/booking/admin/requests/${id}`), { bearer: key, json: { action: 'bogus' } })).status).toBe(409);
    expect((await call('PATCH', path(`/api/booking/admin/requests/${id}`), { bearer: key, json: { action: 'reject' } })).json()).toEqual({ status: 'rejected' });
    await flushWaitUntil();
    expect(lineApi.calls('POST', '/v2/bot/message/push')[0]!.json().messages[0].text).toContain('お取りできませんでした');
    const missing = await call('PATCH', path('/api/booking/admin/requests/nope'), { bearer: key, json: { action: 'approve' } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ error: 'not_found' });
  });

  it('別のアカウントの予約は 404', async () => {
    const id = await insertBooking(f);
    const other = await createLineAccount();
    const res = await call('PATCH', adminPath(`/api/booking/admin/requests/${id}`, other.id), { bearer: key, json: { action: 'approve' } });
    expect(res.status).toBe(404);
  });
});
