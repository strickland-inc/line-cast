// /admin/booking/staff/shifts の loader と action、描画。
// 約束: 別のアカウントのスタッフは ID を直しても開けない。連携の解除と応急枠の削除の失敗は画面に出る。
// Google のトークンと暗号化の鍵は、画面の値にも応答にも出さない。
import '../happy';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/booking/staff/shifts.server';
import StaffShiftsPage from '../../../pages/admin/booking/staff/shifts';
import { createLineAccount, createStaff, setEnv, testDb } from '../../helpers';
import { mockGoogle, TEST_TOKEN_KEY, type GoogleMock } from '../../booking/helpers';
import { insertSalonStaff, jstDay, openEveryDay, rows } from '../../booking/salon-fixtures';
import { headingOrderOk, headings, ssrPage } from '../analytics/render';
import { callPage, loadProps } from './page-app';

const REFRESH = 'plain-refresh-secret-value';
const ACCESS = 'plain-access-secret-value';
const CLIENT_SECRET = 'test-client-secret-value';

let google: GoogleMock;

beforeEach(() => {
  google = mockGoogle().calendarDefaults();
});

async function world(role: 'owner' | 'admin' | 'staff' = 'staff') {
  const member = await createStaff({ role });
  const account = await createLineAccount();
  const other = await createLineAccount();
  const a = await insertSalonStaff(account.id);
  const b = await insertSalonStaff(account.id);
  const foreign = await insertSalonStaff(other.id);
  return { member, account, other, a, b, foreign, opts: { apiKey: member.apiKey, accountId: account.id } };
}
type World = Awaited<ReturnType<typeof world>>;

const url = (staffId: string, extra = '') => `/admin/booking/staff/shifts?staff_id=${staffId}${extra}`;
const action = (w: World, name: string, json: unknown, query = '') =>
  callPage(page, 'POST', `/admin/booking/staff/shifts?${name}${query}`, { ...w.opts, json });

const addShift = (staffId: string, date: string, start = '11:00', end = '17:00') => {
  const id = crypto.randomUUID();
  return testDb()
    .run(sql`INSERT INTO staff_shifts (id, staff_id, work_date, start_time, end_time) VALUES (${id}, ${staffId}, ${date}, ${start}, ${end})`)
    .then(() => id);
};

const connect = (w: World, staffId: string, auth = 'oauth') =>
  testDb().run(sql`
    INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, access_token, refresh_token, auth_type, is_active, last_verified_at, last_error)
    VALUES (${crypto.randomUUID()}, 'primary', ${w.account.id}, ${staffId}, ${ACCESS}, ${REFRESH}, ${auth}, 1, '2026-11-28T10:00:00.000Z', 'Google の応答が 403 でした')`);

const ruleRows = (staffId: string) =>
  rows<{ weekday: number; start_time: string; end_time: string }>(
    sql`SELECT weekday, start_time, end_time FROM staff_availability_rules WHERE staff_id = ${staffId} ORDER BY weekday`,
  );

const oauthEnv = () =>
  setEnv({ TOKEN_ENCRYPTION_KEY: TEST_TOKEN_KEY, GOOGLE_OAUTH_CLIENT_ID: 'test-client-id', GOOGLE_OAUTH_CLIENT_SECRET: CLIENT_SECRET });

describe('loader', () => {
  it('未ログインは /admin/login へ', async () => {
    const res = await callPage(page, 'GET', url('x'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('保存前のスタッフは初期の週（月〜土 10:00〜19:00）で、予約枠はまだ出ないと分かる', async () => {
    const w = await world();
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.status).toBe('ok');
    expect(props.hasWorkingHours).toBe(false);
    expect(props.weekly).toHaveLength(7);
    expect(props.weekly[0]).toMatchObject({ weekday: 0, enabled: false });
    expect(props.weekly[1]).toMatchObject({ enabled: true, start: '10:00', end: '19:00' });
    expect(props.shifts).toEqual([]);
    expect(props.googleResult).toBeNull();
  });

  it('保存済みの週と、今日以降の応急枠だけを出す（過去の枠は出さない）', async () => {
    const w = await world();
    await openEveryDay(w.a);
    await addShift(w.a, jstDay(-3));
    await addShift(w.a, jstDay(4), '10:00', '12:00');
    await addShift(w.a, jstDay(2), '13:00', '15:00');
    await addShift(w.b, jstDay(3));
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.hasWorkingHours).toBe(true);
    expect(props.weekly.every((d: { enabled: boolean; start: string }) => d.enabled && d.start === '09:00')).toBe(true);
    expect(props.shifts.map((s: { work_date: string }) => s.work_date)).toEqual([jstDay(2), jstDay(4)]);
    expect(props.shiftsTotal).toBe(2);
  });

  it('毎週のルールが無くても、今日以降の応急枠があれば予約枠が出ると扱う', async () => {
    const w = await world();
    await addShift(w.a, jstDay(2));
    expect((await loadProps(page, url(w.a), w.opts)).hasWorkingHours).toBe(true);
  });

  it('別のアカウントのスタッフは ID を直しても開けない', async () => {
    const w = await world();
    await addShift(w.foreign, jstDay(2));
    const props = await loadProps(page, url(w.foreign), w.opts);
    expect(props.status).toBe('not-found');
    expect(props.staffMember).toBeNull();
    expect(JSON.stringify(props)).not.toContain(w.foreign);
    expect((await loadProps(page, url('no-such-staff'), w.opts)).status).toBe('not-found');
  });

  it('スタッフ未指定、アカウント未選択の状態', async () => {
    const w = await world();
    expect((await loadProps(page, '/admin/booking/staff/shifts', w.opts)).status).toBe('no-staff');
    expect((await loadProps(page, url(w.a), { apiKey: w.member.apiKey, accountId: null })).status).toBe('no-account');
  });

  it('?google= は connected、denied、error だけを読む', async () => {
    const w = await world();
    for (const v of ['connected', 'denied', 'error']) {
      expect((await loadProps(page, url(w.a, `&google=${v}`), w.opts)).googleResult).toBe(v);
    }
    expect((await loadProps(page, url(w.a, '&google=<script>'), w.opts)).googleResult).toBeNull();
    expect((await loadProps(page, url(w.a, '&google=ok'), w.opts)).googleResult).toBeNull();
  });

  it('OAuth が未設定なら、接続できない理由を文で持つ', async () => {
    const w = await world();
    const none = (await loadProps(page, url(w.a), w.opts)).google;
    expect(none.oauthReady).toBe(false);
    expect(none.oauthBlockedReason).toContain('Google OAuth');

    setEnv({ GOOGLE_OAUTH_CLIENT_ID: 'test-client-id', GOOGLE_OAUTH_CLIENT_SECRET: CLIENT_SECRET });
    const noKey = (await loadProps(page, url(w.a), w.opts)).google;
    expect(noKey.oauthReady).toBe(false);
    expect(noKey.oauthBlockedReason).toContain('暗号化鍵');

    oauthEnv();
    const ready = (await loadProps(page, url(w.a), w.opts)).google;
    expect(ready).toMatchObject({ oauthReady: true, oauthBlockedReason: null });
  });

  it('接続の状態を出すが、トークンも鍵もクライアントの秘密も値に入らない', async () => {
    const w = await world();
    oauthEnv();
    await connect(w, w.a);
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.google.connection).toMatchObject({ calendar_id: 'primary', auth_type: 'oauth', last_error: 'Google の応答が 403 でした' });
    const text = JSON.stringify(props);
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET, TEST_TOKEN_KEY]) expect(text).not.toContain(secret);
    expect(Object.keys(props.google.connection).sort()).toEqual(['auth_type', 'calendar_id', 'last_error', 'last_verified_at']);
  });

  it('長いエラーの文は切る', async () => {
    const w = await world();
    await connect(w, w.a);
    await testDb().run(sql`UPDATE google_calendar_connections SET last_error = ${'x'.repeat(1000)} WHERE staff_id = ${w.a}`);
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.google.connection.last_error.length).toBeLessThanOrEqual(200);
  });
});

describe('saveWeekly', () => {
  const week = (over: Record<number, Record<string, unknown>> = {}) =>
    Array.from({ length: 7 }, (_, weekday) => ({ weekday, enabled: weekday !== 0, start: '10:00', end: '19:00', ...over[weekday] }));

  it('誰でも保存できる。受付する曜日だけが入り、休みの曜日は消える', async () => {
    for (const role of ['owner', 'admin', 'staff'] as const) {
      const w = await world(role);
      await openEveryDay(w.a);
      const res = await action(w, 'saveWeekly', { staff_id: w.a, days: week({ 3: { enabled: false }, 6: { start: '09:30', end: '13:00' } }) });
      expect(res.status, role).toBeLessThan(300);
      const saved = await ruleRows(w.a);
      expect(saved.map((r) => r.weekday)).toEqual([1, 2, 4, 5, 6]);
      expect(saved.find((r) => r.weekday === 6)).toMatchObject({ start_time: '09:30', end_time: '13:00' });
    }
  });

  it('保存した週は loader で同じ形に戻る', async () => {
    const w = await world();
    await action(w, 'saveWeekly', { staff_id: w.a, days: week({ 2: { enabled: false } }) });
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.hasWorkingHours).toBe(true);
    expect(props.weekly.map((d: { enabled: boolean }) => d.enabled)).toEqual([false, true, false, true, true, true, true]);
  });

  it('終了が開始以前、時刻の形の誤りは曜日の名前つきで欄ごとに返し、何も書かない', async () => {
    const w = await world();
    await openEveryDay(w.a);
    const res = await action(w, 'saveWeekly', {
      staff_id: w.a,
      days: week({ 1: { start: '19:00', end: '10:00' }, 2: { start: '9:00' }, 3: { end: '' }, 4: { start: '10:00', end: '10:00' } }),
    });
    expect(res.status).toBe(422);
    const errors = res.json().errors as Record<string, string>;
    expect(errors['days.1.end']).toBe('月曜日の終了は、開始より後の時刻にしてください');
    expect(errors['days.2.start']).toContain('火曜日の開始時刻');
    expect(errors['days.3.end']).toContain('水曜日の終了時刻');
    expect(errors['days.4.end']).toContain('木曜日の終了は');
    expect(await ruleRows(w.a)).toHaveLength(7);
    expect((await ruleRows(w.a))[0]).toMatchObject({ start_time: '09:00' });
  });

  it('休みの曜日の時刻は確かめない', async () => {
    const w = await world();
    const res = await action(w, 'saveWeekly', { staff_id: w.a, days: week({ 0: { enabled: false, start: 'bad', end: '' } }) });
    expect(res.status).toBeLessThan(300);
  });

  it('同じ曜日が2つ、範囲外の曜日は 400', async () => {
    const w = await world();
    const dup = await action(w, 'saveWeekly', { staff_id: w.a, days: [week()[1], week()[1]] });
    expect(dup.status).toBe(400);
    const range = await action(w, 'saveWeekly', { staff_id: w.a, days: [{ weekday: 9, enabled: true, start: '10:00', end: '12:00' }] });
    expect(range.status).toBe(400);
    expect(await ruleRows(w.a)).toEqual([]);
  });

  it('別のアカウントのスタッフには書けない', async () => {
    const w = await world();
    const res = await action(w, 'saveWeekly', { staff_id: w.foreign, days: week() });
    expect(res.status).toBe(404);
    expect(res.text).toContain('このアカウントのスタッフではありません');
    expect(await ruleRows(w.foreign)).toEqual([]);
  });

  it('アカウント未選択は 400', async () => {
    const w = await world();
    const res = await callPage(page, 'POST', '/admin/booking/staff/shifts?saveWeekly', { apiKey: w.member.apiKey, accountId: null, json: { staff_id: w.a, days: week() } });
    expect(res.status).toBe(400);
  });
});

describe('deleteShift', () => {
  it('応急枠を1件消す。ほかの枠は残る', async () => {
    const w = await world();
    const keep = await addShift(w.a, jstDay(2));
    const gone = await addShift(w.a, jstDay(3));
    const res = await action(w, 'deleteShift', { staff_id: w.a, shift_id: gone });
    expect(res.status).toBeLessThan(300);
    const left = await rows<{ id: string }>(sql`SELECT id FROM staff_shifts WHERE staff_id = ${w.a}`);
    expect(left.map((r) => r.id)).toEqual([keep]);
  });

  it('別のスタッフの応急枠の ID を、自分のスタッフの名前で消そうとしても消えない', async () => {
    const w = await world();
    const others = await addShift(w.b, jstDay(2));
    await action(w, 'deleteShift', { staff_id: w.a, shift_id: others });
    expect(await rows(sql`SELECT id FROM staff_shifts WHERE id = ${others}`)).toHaveLength(1);
  });

  it('別のアカウントのスタッフでは 404 で止まり、枠は残る。失敗は画面に出せる文になる', async () => {
    const w = await world();
    const foreignShift = await addShift(w.foreign, jstDay(2));
    const res = await action(w, 'deleteShift', { staff_id: w.foreign, shift_id: foreignShift });
    expect(res.status).toBe(404);
    expect(res.text).toContain('このアカウントのスタッフではありません');
    expect(await rows(sql`SELECT id FROM staff_shifts WHERE id = ${foreignShift}`)).toHaveLength(1);
  });

  it('枠の ID が無ければ入力の誤り', async () => {
    const w = await world();
    const res = await action(w, 'deleteShift', { staff_id: w.a });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe('disconnectGoogle', () => {
  it('Google に失効を伝え、トークンを消して無効にする', async () => {
    const w = await world();
    oauthEnv();
    await connect(w, w.a);
    google.on('POST', '/revoke', { status: 200, text: '' });
    const res = await action(w, 'disconnectGoogle', { staff_id: w.a });
    expect(res.status).toBeLessThan(300);
    expect(google.calls('POST', '/revoke')).toHaveLength(1);
    const [row] = await rows<{ is_active: number; refresh_token: string | null; access_token: string | null }>(
      sql`SELECT is_active, refresh_token, access_token FROM google_calendar_connections WHERE staff_id = ${w.a}`,
    );
    expect(row).toEqual({ is_active: 0, refresh_token: null, access_token: null });
    expect((await loadProps(page, url(w.a), w.opts)).google.connection).toBeNull();
  });

  it('別のアカウントのスタッフの連携は解除できず、文で失敗を返す', async () => {
    const w = await world();
    await testDb().run(sql`
      INSERT INTO google_calendar_connections (id, calendar_id, line_account_id, staff_id, refresh_token, auth_type, is_active)
      VALUES (${crypto.randomUUID()}, 'primary', ${w.other.id}, ${w.foreign}, ${REFRESH}, 'oauth', 1)`);
    const res = await action(w, 'disconnectGoogle', { staff_id: w.foreign });
    expect(res.status).toBe(404);
    expect(res.text).toContain('このアカウントのスタッフではありません');
    const [row] = await rows<{ is_active: number }>(sql`SELECT is_active FROM google_calendar_connections WHERE staff_id = ${w.foreign}`);
    expect(row!.is_active).toBe(1);
  });
});

describe('connectCalendar（サービスアカウント）', () => {
  it('サービスアカウントが無ければ、文で断る', async () => {
    const w = await world();
    const res = await action(w, 'connectCalendar', { staff_id: w.a, calendar_id: 'salon@example.test' });
    expect(res.status).toBe(502);
    expect(res.text).toContain('サービスアカウントが設定されていません');
  });

  it('カレンダー ID が空なら入力の誤り', async () => {
    const w = await world();
    const res = await action(w, 'connectCalendar', { staff_id: w.a, calendar_id: '  ' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.json())).toContain('カレンダー ID を入力してください');
  });

  it('設定があれば接続して、loader に出る。トークンの列は空のまま', async () => {
    const w = await world();
    const { privateKey } = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
    const label = ['PRIVATE', 'KEY'].join(' ');
    setEnv({ GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@example.test', GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: `-----BEGIN ${label}-----\n${pkcs8}\n-----END ${label}-----` });
    const res = await action(w, 'connectCalendar', { staff_id: w.a, calendar_id: ' salon@example.test ' });
    expect(res.status).toBeLessThan(300);
    const props = await loadProps(page, url(w.a), w.opts);
    expect(props.google.connection).toMatchObject({ calendar_id: 'salon@example.test', auth_type: 'service_account' });
    expect(props.google.serviceAccount).toEqual({ configured: true, email: 'sa@example.test' });
    expect(JSON.stringify(props)).not.toContain(pkcs8);
  });
});

describe('connectGoogle（Google の認可画面へ）', () => {
  it('認可 URL へ 303 で転送する。Google は呼ばない', async () => {
    const w = await world();
    oauthEnv();
    const res = await callPage(page, 'POST', `/admin/booking/staff/shifts?connectGoogle&staff_id=${w.a}`, w.opts);
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('client_id')).toBe('test-client-id');
    expect(res.headers.get('location')).not.toContain(CLIENT_SECRET);
    expect(google.requests).toHaveLength(0);
  });

  it('OAuth が未設定、別のアカウントのスタッフ、スタッフ未指定は、画面の google=error に戻す', async () => {
    const w = await world();
    const unset = await callPage(page, 'POST', `/admin/booking/staff/shifts?connectGoogle&staff_id=${w.a}`, w.opts);
    expect(unset.status).toBe(303);
    expect(unset.headers.get('location')).toBe(`/admin/booking/staff/shifts?staff_id=${w.a}&google=error`);

    oauthEnv();
    const foreign = await callPage(page, 'POST', `/admin/booking/staff/shifts?connectGoogle&staff_id=${w.foreign}`, w.opts);
    expect(foreign.status).toBe(303);
    expect(foreign.headers.get('location')).toContain('google=error');
    expect(foreign.headers.get('location')).not.toContain('accounts.google.com');

    const none = await callPage(page, 'POST', '/admin/booking/staff/shifts?connectGoogle', w.opts);
    expect(none.headers.get('location')).toBe('/admin/booking/staff/shifts?google=error');
  });

  it('未ログインは /admin/login へ（変更系なので 303）', async () => {
    const w = await world();
    const res = await callPage(page, 'POST', `/admin/booking/staff/shifts?connectGoogle&staff_id=${w.a}`, { accountId: w.account.id });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/admin/login');
  });
});

describe('描画', () => {
  const render = async (w: World, staffId: string, extra = '') => {
    const props = await loadProps(page, url(staffId, extra), w.opts);
    return ssrPage(<StaffShiftsPage {...props} />, { path: '/admin/booking/staff/shifts', query: `staff_id=${staffId}${extra}` }).root;
  };

  it('h1は1つで、見出しの順が飛ばない。曜日の7行と、保存の button がある', async () => {
    const w = await world();
    const root = await render(w, w.a);
    const h = headings(root);
    expect(h.h1).toEqual(['受付時間とカレンダー連携']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.querySelectorAll('input[type=time]')).toHaveLength(12);
    expect(root.textContent).toContain('受付時間を保存');
    expect(root.textContent).toContain('受付時間がまだ保存されていません');
    // 応急枠が1件あれば、予約枠は出るので注意は出さない
    await addShift(w.a, jstDay(2));
    expect((await render(w, w.a)).textContent).not.toContain('受付時間がまだ保存されていません');
  });

  it('OAuth が未設定なら、接続の button を無効にして理由を文で出す', async () => {
    const w = await world();
    const root = await render(w, w.a);
    const button = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Google アカウントで接続'));
    expect(button?.hasAttribute('disabled')).toBe(true);
    expect(root.textContent).toContain('管理者が Google OAuth を設定する必要があります');
  });

  it('OAuth が使えるなら、接続は普通のフォームの送信で、トークンは描画に出ない', async () => {
    const w = await world();
    oauthEnv();
    const root = await render(w, w.a);
    const form = root.querySelector<HTMLFormElement>('form[action*="connectGoogle"]');
    expect(form?.getAttribute('method')).toBe('post');
    expect(form?.getAttribute('action')).toBe(`/admin/booking/staff/shifts?connectGoogle&staff_id=${w.a}`);
    await connect(w, w.a);
    const connected = await render(w, w.a);
    expect(connected.textContent).toContain('連携を解除');
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET, TEST_TOKEN_KEY]) expect(connected.innerHTML).not.toContain(secret);
  });

  it('?google= の結果を文で出す', async () => {
    const w = await world();
    const texts = {
      connected: await render(w, w.a, '&google=connected'),
      denied: await render(w, w.a, '&google=denied'),
      error: await render(w, w.a, '&google=error'),
    };
    expect(texts.connected.textContent).toContain('接続しました');
    expect(texts.denied.textContent).toContain('許可');
    expect(texts.error.textContent).toContain('接続できません');
    expect(new Set(Object.values(texts).map((r) => r.querySelector('[role=status],[role=alert],.lc-notice')?.textContent)).size).toBe(3);
  });

  it('応急枠の削除 button は、日付と時間を含む名前を持つ', async () => {
    const w = await world();
    await addShift(w.a, jstDay(2), '11:00', '17:00');
    const root = await render(w, w.a);
    const label = Array.from(root.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? '').find((l) => l.includes('削除'));
    expect(label).toContain('11:00〜17:00');
  });

  it('スタッフが開けないときは、入力欄を出さず理由の文を出す', async () => {
    const w = await world();
    const root = await render(w, w.foreign);
    expect(headings(root).h1).toHaveLength(1);
    expect(root.querySelectorAll('input')).toHaveLength(0);
    expect(root.textContent).toContain('スタッフが見つかりません');
  });
});
