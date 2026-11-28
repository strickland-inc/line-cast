import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createJobContext } from '../../src/server/jobs';
import { processWebinarFollowups, processWebinarReminders } from '../../src/server/webinars';
import { call, createFriend, createLineAccount, lineApi, setEnv, testDb } from '../helpers';
import { mockGoogle } from './helpers';
import { count, freezeTime, insertWebinar, liffViewer, NOW, NOW_EPOCH, onceAt } from './webinars-fixtures';

afterEach(() => {
  vi.useRealTimers();
});

const jobContext = () => createJobContext({ now: new Date(), sleep: async () => {} });

describe('processWebinarReminders', () => {
  it('2本同時に走っても、開始前の予約に1回だけ送り、messages_log も1行', async () => {
    freezeTime();
    const account = await createLineAccount({ liffId: '2000000002-remind' });
    const friend = await createFriend({ lineAccountId: account.id });
    const start = NOW_EPOCH + 120;
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(start)] });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-1', ${w.id}, ${friend.id}, ${start}, 'x')`);
    const ctx = await jobContext();
    const results = await Promise.all([processWebinarReminders(ctx), processWebinarReminders(ctx)]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(1);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers['x-line-retry-key']).toBe('reg-1');
    expect(pushes[0]!.json().messages[0].text).toContain('まもなくライブ配信が始まります');
    expect(await count('messages_log', "source = 'webinar'")).toBe(1);
    expect(await count('webinar_registrations', 'notified_at IS NOT NULL')).toBe(1);
  });

  it('送信に失敗したら notified_at を戻し、次の回で送り直す', async () => {
    freezeTime();
    const account = await createLineAccount({ liffId: '2000000002-remind' });
    const friend = await createFriend({ lineAccountId: account.id });
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(NOW_EPOCH)] });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-2', ${w.id}, ${friend.id}, ${NOW_EPOCH}, 'x')`);
    lineApi.once('POST', '/v2/bot/message/push', { status: 500, json: { message: 'boom' } });
    expect(await processWebinarReminders(await jobContext())).toEqual({ sent: 0, failed: 1 });
    expect(await count('webinar_registrations', 'notified_at IS NULL')).toBe(1);
    expect(await processWebinarReminders(await jobContext())).toEqual({ sent: 1, failed: 0 });
    expect(lineApi.calls('POST', '/v2/bot/message/push').at(-1)!.json().messages[0].text).toContain('ライブ配信が始まりました');
  });

  it('ブロック中の友だちは送らずに消化する', async () => {
    freezeTime();
    const account = await createLineAccount({ liffId: '2000000002-remind' });
    const friend = await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    const w = await insertWebinar({ accountId: account.id, schedule: [onceAt(NOW_EPOCH + 60)] });
    await testDb().run(sql`
      INSERT INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, created_at)
      VALUES ('reg-3', ${w.id}, ${friend.id}, ${NOW_EPOCH + 60}, 'x')`);
    await processWebinarReminders(await jobContext());
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
    expect(await count('webinar_registrations', 'notified_at IS NOT NULL')).toBe(1);
  });
});

describe('processWebinarFollowups', () => {
  it('予約メニューを開いて予約しなかった人に1回だけ送る（2本同時でも1通）', async () => {
    freezeTime();
    const account = await createLineAccount({ liffId: '2000000003-follow' });
    const friend = await createFriend({ lineAccountId: account.id });
    const w = await insertWebinar({ accountId: account.id, title: '特別ライブ' });
    await testDb().run(sql`
      INSERT INTO webinar_followup_configs (webinar_id, enabled_at, picker_delay_minutes) VALUES (${w.id}, '2026-11-30T00:00:00.000+09:00', 30)`);
    await testDb().run(sql`
      INSERT INTO webinar_picker_opens (id, webinar_id, friend_id, opened_at) VALUES ('p1', ${w.id}, ${friend.id}, '2026-12-01T11:00:00.000+09:00')`);
    const ctx = await jobContext();
    await Promise.all([processWebinarFollowups(ctx), processWebinarFollowups(ctx)]);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.json().messages[0].text).toContain('先ほど「特別ライブ」のライブページを開いてくださった方へ');
    expect(await count('webinar_journey_followups', "kind = 'picker_no_registration' AND status = 'sent' AND last_error IS NULL")).toBe(1);
    await processWebinarFollowups(await jobContext());
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
  });
});

describe('個別相談の予約（consultation-slots と consultation-book）', () => {
  async function setup() {
    freezeTime();
    setEnv({ GOOGLE_OAUTH_CLIENT_ID: 'client', GOOGLE_OAUTH_CLIENT_SECRET: 'secret' });
    const viewer = await liffViewer();
    const accountId = viewer.account.id;
    const w = await insertWebinar({ accountId, title: '相談ライブ' });
    const staffId = crypto.randomUUID();
    const menuId = crypto.randomUUID();
    await testDb().run(sql`INSERT INTO staff (id, line_account_id, name, display_name) VALUES (${staffId}, ${accountId}, 'sato', '佐藤')`);
    await testDb().run(sql`
      INSERT INTO menus (id, line_account_id, name, duration_minutes, base_price) VALUES (${menuId}, ${accountId}, '15分相談', 15, 0)`);
    await testDb().run(sql`INSERT INTO staff_menus (staff_id, menu_id, is_offered) VALUES (${staffId}, ${menuId}, 1)`);
    for (let weekday = 0; weekday < 7; weekday++) {
      await testDb().run(sql`
        INSERT INTO staff_availability_rules (id, staff_id, weekday, start_time, end_time)
        VALUES (${crypto.randomUUID()}, ${staffId}, ${weekday}, '09:00', '18:00')`);
    }
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, refresh_token, auth_type, is_active)
      VALUES ('gc1', 'primary', ${accountId}, ${staffId}, 'refresh-1', 'oauth', 1)`);
    await testDb().run(sql`
      INSERT INTO webinar_followup_configs (webinar_id, enabled_at, booking_menu_id, booking_url)
      VALUES (${w.id}, '2026-11-01T00:00:00.000+09:00', ${menuId}, 'https://example.test/book')`);
    await testDb().run(sql`INSERT INTO forms (id, name) VALUES ('form-1', '診断')`);
    await testDb().run(sql`
      INSERT INTO webinar_ctas (id, webinar_id, at_seconds, kind, title, button_label, form_id, created_at, updated_at)
      VALUES ('cta-1', ${w.id}, 60, 'form', '診断', '開く', 'form-1', 'x', 'x')`);
    await testDb().run(sql`INSERT INTO form_submissions (id, form_id, friend_id) VALUES ('fs-1', 'form-1', ${viewer.friend.id})`);
    const google = mockGoogle().calendarDefaults();
    return { ...viewer, w, staffId, menuId, google };
  }
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  // 2026-12-02 10:00 JST
  const slot = '2026-12-02T01:00:00.000Z';

  it('空き枠を返す。フォーム未送信なら 403 form_required', async () => {
    const { w, token } = await setup();
    const res = await call('GET', `/api/liff/webinars/${w.slug}/consultation-slots`, { headers: auth(token) });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ calendarReady: true, fallbackUrl: 'https://example.test/book', menu: { name: '15分相談', durationMinutes: 15 }, existingBooking: null });
    expect(data.slots.some((s: { startsAt: string }) => s.startsAt === slot)).toBe(true);
    await testDb().run(sql`DELETE FROM form_submissions`);
    const denied = await call('GET', `/api/liff/webinars/${w.slug}/consultation-slots`, { headers: auth(token) });
    expect(denied.status).toBe(403);
    expect(denied.json()).toEqual({ ok: false, error: 'form_required' });
  });

  it('Meet つきの予定を作って confirmed にし、リマインダを登録して確定を送る', async () => {
    const { w, token, friend, google } = await setup();
    google.on('POST', '/calendar/v3/calendars/primary/events', (req) => ({
      json: { id: req.json().id, hangoutLink: 'https://meet.google.com/abc-defg-hij' },
    }));
    const res = await call('POST', `/api/liff/webinars/${w.slug}/consultation-book`, { headers: auth(token), json: { startsAt: slot } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ status: 'confirmed', startsAt: slot, meetUrl: 'https://meet.google.com/abc-defg-hij', created: true });
    expect(await count('bookings', "status = 'confirmed' AND external_event_id IS NOT NULL")).toBe(1);
    expect(await count('meet_consultations', "status = 'confirmed'")).toBe(1);
    expect(await count('meet_consultation_reminders')).toBe(2);
    const push = lineApi.calls('POST', '/v2/bot/message/push')[0]!;
    expect(push.headers['x-line-retry-key']).toBe(data.bookingId);
    expect(await count('messages_log', `friend_id = '${friend.id}' AND source = 'webinar'`)).toBe(1);
    // 同じ人がもう一度押しても新しく作らず、今の予約を返す
    const again = await call('POST', `/api/liff/webinars/${w.slug}/consultation-book`, { headers: auth(token), json: { startsAt: slot } });
    expect(again.status).toBe(200);
    expect(again.json().data).toMatchObject({ bookingId: data.bookingId, created: false });
  });

  it('Meet の URL が返らなければ予約を cancelled に戻し、予定を消して 503', async () => {
    const { w, token, google } = await setup();
    google.on('POST', '/calendar/v3/calendars/primary/events', (req) => ({ json: { id: req.json().id } }));
    google.on('DELETE', /^\/calendar\/v3\/calendars\/primary\/events\/[^/]+$/, { status: 204 });
    const res = await call('POST', `/api/liff/webinars/${w.slug}/consultation-book`, { headers: auth(token), json: { startsAt: slot } });
    expect(res.status).toBe(503);
    expect(res.json()).toEqual({ ok: false, error: 'calendar_provisioning_failed' });
    expect(await count('bookings', "status = 'cancelled'")).toBe(1);
    expect(await count('meet_consultations')).toBe(0);
    expect(google.calls('DELETE')).toHaveLength(1);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });

  it('startsAt が無ければ 422、空いていない時刻は 409', async () => {
    const { w, token } = await setup();
    const missing = await call('POST', `/api/liff/webinars/${w.slug}/consultation-book`, { headers: auth(token), json: {} });
    expect(missing.status).toBe(422);
    expect(missing.json()).toEqual({ ok: false, error: 'invalid_starts_at' });
    const busy = await call('POST', `/api/liff/webinars/${w.slug}/consultation-book`, {
      headers: auth(token),
      json: { startsAt: new Date(NOW.getTime() + 10 * 60_000).toISOString() },
    });
    expect(busy.status).toBe(409);
    expect(busy.json()).toEqual({ ok: false, error: 'slot_not_available' });
  });
});
