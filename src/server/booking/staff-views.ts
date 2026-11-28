// 予約のスタッフまわりの2画面の読み書き。
//   /admin/booking/menus/staff?menu_id=（メニューごとの、スタッフの提供と所要分・料金の上書き）
//   /admin/booking/staff/shifts?staff_id=（毎週の受付時間、Google カレンダー、日付別の応急枠）
// 書き込みは管理 API と同じ関数（salon-admin.ts、salon-calendar.ts）を invokeAdminHandler で呼ぶ。
// そのため account_id（選択中のアカウントが、そのスタッフの扱えるものか）と、スタッフ・メニューがそのアカウントのものかは、
// 画面でもう一度確かめず、管理 API の入口（requireManageableAccount、staffInAccount）の判定をそのまま使う。
// 読み取りは、画面用に1回のクエリにまとめたものだけをここに置く。どれもアカウントの条件を SQL に持つ。
// Google のトークンは、ここにも画面にも渡さない。getStaffCalendar が返す項目（接続の有無と確認日時）だけを使う。
import type { Context } from 'hono';
import { db, sql } from 'void/db';
import { env } from 'void/env';
import { ValidationError } from 'void/handler';
import { jstToday } from '../../ui/booking/format';
import {
  HHMM,
  MAX_OVERRIDE_MINUTES,
  MAX_OVERRIDE_PRICE,
  parseOverride,
  weekdayName,
  weeklyFromRules,
  type AvailabilityRule,
  type DayHours,
  type GoogleView,
  type MenuStaffRow,
  type ShiftRow,
} from '../../ui/booking/staff-model';
import type { AuthenticatedStaff } from '../auth/types';
import { manageableAccount } from './account-access';
import { ensureOk, failAction, invokeAdminHandler, selectedAccountSummary, type InvokeResult } from './admin-views';
import {
  deleteShift,
  getAvailabilityRules,
  getStaffMenus,
  listShifts,
  putAvailabilityRules,
  putStaffMenus,
} from './salon-admin';
import { deleteStaffCalendar, getStaffCalendar, oauthStart, putStaffCalendar } from './salon-calendar';

export type PageAccount = { id: string; name: string; liffId: string | null };

export type AccountResolution = { ok: true; account: PageAccount } | { ok: false; reason: 'no-account' | 'forbidden' };

/** 選択中のアカウントを、そのスタッフが扱えるものとして確かめる */
export async function resolvePageAccount(c: Context, staff: AuthenticatedStaff): Promise<AccountResolution> {
  const account = await selectedAccountSummary(c);
  if (!account) return { ok: false, reason: 'no-account' };
  if (!(await manageableAccount(staff, account.id))) return { ok: false, reason: 'forbidden' };
  return { ok: true, account };
}

/** action の入口。アカウントが選ばれていない、扱えないときは、画面に出せる文で止める */
async function requireActionAccount(c: Context, staff: AuthenticatedStaff): Promise<PageAccount> {
  const resolved = await resolvePageAccount(c, staff);
  if (resolved.ok) return resolved.account;
  failAction(resolved.reason === 'no-account' ? 400 : 403, resolved.reason === 'no-account' ? 'サイドバーでアカウントを選択してください' : 'このアカウントは操作できません');
}

function call<T>(c: Context, staff: AuthenticatedStaff, accountId: string, handler: Parameters<typeof invokeAdminHandler>[1], method: 'GET' | 'PUT' | 'POST' | 'DELETE', pattern: string, params: Record<string, string>, body?: unknown, query: Record<string, string | undefined> = {}) {
  return invokeAdminHandler<T>(c, handler, { method, pattern, params, query: { account_id: accountId, ...query }, body, staff });
}

const COMMON_ERRORS: Record<string, string> = {
  account_forbidden: 'このアカウントは操作できません',
  missing_account_id: 'サイドバーでアカウントを選択してください',
  staff_not_found_in_account: 'このアカウントのスタッフではありません。サイドバーでアカウントを切り替えてください',
};

// ─── メニュー × スタッフ ────────────────────────────────────────────────────

export interface MenuInfo {
  id: string;
  name: string;
  duration_minutes: number;
  buffer_after_minutes: number;
  base_price: number;
  is_active: number;
}

/** このアカウントの未削除のメニュー。他のアカウントのメニューの ID なら null */
export async function readMenuInfo(accountId: string, menuId: string): Promise<MenuInfo | null> {
  const row = await db.get<MenuInfo>(sql`
    SELECT id, name, duration_minutes, buffer_after_minutes, base_price, is_active
      FROM menus WHERE id = ${menuId} AND line_account_id = ${accountId} AND deleted_at IS NULL`);
  return row ?? null;
}

/** このアカウントの未削除のスタッフ全員と、このメニューの提供状況（行が無ければ提供しない・上書きなし） */
export async function readMenuStaffRows(accountId: string, menuId: string): Promise<MenuStaffRow[]> {
  return db.all<MenuStaffRow>(sql`
    SELECT s.id AS staff_id, s.name, s.display_name, s.role, s.profile_image_url,
           s.is_designation_optional, s.is_active,
           COALESCE(sm.is_offered, 0) AS is_offered, sm.override_duration_minutes, sm.override_price
      FROM staff s
      LEFT JOIN staff_menus sm ON sm.staff_id = s.id AND sm.menu_id = ${menuId}
     WHERE s.line_account_id = ${accountId} AND s.deleted_at IS NULL
     ORDER BY s.sort_order ASC, s.id ASC`);
}

export type MenuStaffView =
  | { status: 'no-account' | 'forbidden' | 'no-menu' | 'not-found' | 'load-error'; account: PageAccount | null; menuId: string; menu: null; rows: MenuStaffRow[] }
  | { status: 'ok'; account: PageAccount; menuId: string; menu: MenuInfo; rows: MenuStaffRow[] };

export async function loadMenuStaffView(c: Context, staff: AuthenticatedStaff, menuId: string): Promise<MenuStaffView> {
  const base = { menuId, menu: null, rows: [] as MenuStaffRow[] };
  const resolved = await resolvePageAccount(c, staff);
  if (!resolved.ok) return { ...base, status: resolved.reason, account: null };
  const { account } = resolved;
  if (!menuId) return { ...base, status: 'no-menu', account };
  try {
    const menu = await readMenuInfo(account.id, menuId);
    if (!menu) return { ...base, status: 'not-found', account };
    return { status: 'ok', account, menuId, menu, rows: await readMenuStaffRows(account.id, menuId) };
  } catch (error) {
    console.error('[booking] menu staff view failed', error instanceof Error ? error.message : 'unknown');
    return { ...base, status: 'load-error', account };
  }
}

export interface MenuStaffSubmission {
  menuId: string;
  rows: Array<{ staff_id: string; is_offered: boolean; override_duration_minutes?: unknown; override_price?: unknown }>;
}

interface MatrixRow {
  menu_id: string;
  is_offered: number;
  override_duration_minutes: number | null;
  override_price: number | null;
}

const MENU_STAFF_ERRORS: Record<string, string> = {
  ...COMMON_ERRORS,
  invalid_menus: '提供するメニューの形が正しくありません',
};

/**
 * 保存。スタッフごとに全メニューの行を取り直し、このメニューの行だけ差し替えて putStaffMenus で書く。
 * 1. 入力を確かめる（誤りは欄ごとに、スタッフの名前つきの文で返す）
 * 2. 全員分の取り直しが終わるまで、何も書かない。1人でも取り直せなければ、古い行で上書きしないために保存を止める
 * 3. 取り直した行と同じ内容のスタッフは書かない
 * 4. 書けなかったスタッフがいれば、名前を挙げる。書けた分は反映済みで、もう一度保存してよい（同じ結果になる）
 */
export async function saveMenuStaff(c: Context, staff: AuthenticatedStaff, input: MenuStaffSubmission): Promise<void> {
  const account = await requireActionAccount(c, staff);
  const menu = await readMenuInfo(account.id, input.menuId);
  if (!menu) failAction(404, 'メニューが見つかりません。メニューの一覧から開き直してください');
  const known = new Map((await readMenuStaffRows(account.id, menu.id)).map((r) => [r.staff_id, r]));

  const errors: Record<string, string> = {};
  const wanted: Array<{ staffId: string; name: string; isOffered: number; duration: number | null; price: number | null }> = [];
  const seen = new Set<string>();
  input.rows.forEach((row, i) => {
    const current = known.get(row.staff_id);
    if (!current || seen.has(row.staff_id)) return failAction(404, 'このアカウントのスタッフではありません。画面を開き直してください');
    seen.add(row.staff_id);
    const duration = parseOverride(row.override_duration_minutes, 1, MAX_OVERRIDE_MINUTES);
    const price = parseOverride(row.override_price, 0, MAX_OVERRIDE_PRICE);
    if (!duration.ok) errors[`rows.${i}.override_duration_minutes`] = `${current.display_name}の所要時間は、1〜${MAX_OVERRIDE_MINUTES}の整数（分）で入力してください`;
    if (!price.ok) errors[`rows.${i}.override_price`] = `${current.display_name}の料金は、0以上の整数（円）で入力してください`;
    if (duration.ok && price.ok) {
      wanted.push({ staffId: row.staff_id, name: current.display_name, isOffered: row.is_offered ? 1 : 0, duration: duration.value, price: price.value });
    }
  });
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);

  // 取り直し。ここで1つでも失敗したら、何も書かずに止める
  const fresh = new Map<string, MatrixRow[]>();
  for (const w of wanted) {
    const result = await call<{ matrix: MatrixRow[] }>(c, staff, account.id, getStaffMenus, 'GET', '/staff/:id/menus', { id: w.staffId });
    if (!result.ok || !result.data) {
      failAction(422, `${w.name}の現在の設定を読み込めなかったため、保存を中止しました。何も変更していません。もう一度お試しください`);
    }
    if (!result.data.matrix.some((m) => m.menu_id === menu.id)) {
      failAction(404, 'メニューが見つかりません。メニューの一覧から開き直してください');
    }
    fresh.set(w.staffId, result.data.matrix);
  }

  const failed: string[] = [];
  let saved = 0;
  for (const w of wanted) {
    const matrix = fresh.get(w.staffId)!;
    const mine = matrix.find((m) => m.menu_id === menu.id)!;
    const same =
      (mine.is_offered ? 1 : 0) === w.isOffered && mine.override_duration_minutes === w.duration && mine.override_price === w.price;
    if (same) continue;
    const menus = matrix.map((m) =>
      m.menu_id === menu.id
        ? { menu_id: m.menu_id, is_offered: w.isOffered === 1, override_duration_minutes: w.duration, override_price: w.price }
        : { menu_id: m.menu_id, is_offered: Boolean(m.is_offered), override_duration_minutes: m.override_duration_minutes, override_price: m.override_price },
    );
    const result = await call(c, staff, account.id, putStaffMenus, 'PUT', '/staff/:id/menus', { id: w.staffId }, { menus });
    if (result.ok) saved += 1;
    else failed.push(w.name);
  }
  if (failed.length > 0) {
    failAction(409, `${failed.join('、')}の設定を保存できませんでした。保存できた${saved}人分は反映されています。もう一度保存してください`);
  }
}

// ─── 受付時間と Google カレンダー ───────────────────────────────────────────

export interface StaffSummary {
  id: string;
  name: string;
  display_name: string;
  role: string | null;
}

/** このアカウントの未削除のスタッフ。他のアカウントのスタッフの ID なら null */
export async function readStaffSummary(accountId: string, staffId: string): Promise<StaffSummary | null> {
  const row = await db.get<StaffSummary>(sql`
    SELECT id, name, display_name, role FROM staff
     WHERE id = ${staffId} AND line_account_id = ${accountId} AND deleted_at IS NULL`);
  return row ?? null;
}

export type GoogleResult = 'connected' | 'denied' | 'error';

export function readGoogleResult(value: string | undefined): GoogleResult | null {
  return value === 'connected' || value === 'denied' || value === 'error' ? value : null;
}

const LAST_ERROR_MAX = 200;

interface CalendarResponse {
  connection: { calendar_id: string; auth_type: string; last_verified_at: string | null; last_error: string | null } | null;
  service_account: { configured: boolean; email: string | null };
  oauth: { configured: boolean };
}

/** 管理 API の応答から、画面に渡す形を作る。暗号化の鍵が無いと oauthStart が 503 を返すので、先に理由を出す */
export function googleViewFrom(data: CalendarResponse): GoogleView {
  const encryptionReady = Boolean(env.TOKEN_ENCRYPTION_KEY?.trim());
  const oauthReady = data.oauth.configured && encryptionReady;
  const oauthBlockedReason = oauthReady
    ? null
    : data.oauth.configured
      ? 'Google アカウントで接続するには、管理者がトークンの暗号化鍵を設定する必要があります。'
      : 'Google アカウントで接続するには、管理者が Google OAuth を設定する必要があります。';
  const c = data.connection;
  return {
    connection: c
      ? {
          calendar_id: c.calendar_id,
          auth_type: c.auth_type,
          last_verified_at: c.last_verified_at,
          last_error: c.last_error ? c.last_error.slice(0, LAST_ERROR_MAX) : null,
        }
      : null,
    oauthReady,
    oauthBlockedReason,
    serviceAccount: { configured: data.service_account.configured, email: data.service_account.email },
  };
}

export type ShiftsView =
  | {
      status: 'no-account' | 'forbidden' | 'no-staff' | 'not-found' | 'load-error';
      account: PageAccount | null;
      staffMember: null;
    }
  | {
      status: 'ok';
      account: PageAccount;
      staffMember: StaffSummary;
      weekly: DayHours[];
      /** 有効な毎週のルール、または今日以降の応急枠がある。無ければ予約枠は出ない */
      hasWorkingHours: boolean;
      shifts: ShiftRow[];
      shiftsTotal: number;
      today: string;
      google: GoogleView;
    };

/** 画面に出す応急枠の上限 */
export const SHIFTS_DISPLAY_LIMIT = 200;

export async function loadShiftsView(c: Context, staff: AuthenticatedStaff, staffId: string): Promise<ShiftsView> {
  const resolved = await resolvePageAccount(c, staff);
  if (!resolved.ok) return { status: resolved.reason, account: null, staffMember: null };
  const { account } = resolved;
  if (!staffId) return { status: 'no-staff', account, staffMember: null };
  try {
    const staffMember = await readStaffSummary(account.id, staffId);
    if (!staffMember) return { status: 'not-found', account, staffMember: null };
    const today = jstToday();
    const [rules, shifts, calendar] = await Promise.all([
      call<{ rules: AvailabilityRule[] }>(c, staff, account.id, getAvailabilityRules, 'GET', '/staff/:id/availability-rules', { id: staffId }),
      call<{ shifts: ShiftRow[] }>(c, staff, account.id, listShifts, 'GET', '/staff/:id/shifts', { id: staffId }, undefined, { from: today, to: '9999-12-31' }),
      call<CalendarResponse>(c, staff, account.id, getStaffCalendar, 'GET', '/staff/:id/google-calendar', { id: staffId }),
    ]);
    if (!rules.ok || !shifts.ok || !calendar.ok || !rules.data || !shifts.data || !calendar.data) {
      return { status: 'load-error', account, staffMember: null };
    }
    const upcoming = shifts.data.shifts;
    return {
      status: 'ok',
      account,
      staffMember,
      weekly: weeklyFromRules(rules.data.rules),
      hasWorkingHours: rules.data.rules.some((r) => r.is_active === 1) || upcoming.length > 0,
      shifts: upcoming.slice(0, SHIFTS_DISPLAY_LIMIT),
      shiftsTotal: upcoming.length,
      today,
      google: googleViewFrom(calendar.data),
    };
  } catch (error) {
    console.error('[booking] shifts view failed', error instanceof Error ? error.message : 'unknown');
    return { status: 'load-error', account, staffMember: null };
  }
}

const RULE_ERRORS: Record<string, string> = {
  ...COMMON_ERRORS,
  invalid_rules: '受付時間の形が正しくありません',
  invalid_weekday: '曜日の値が正しくありません',
  duplicate_weekday: '同じ曜日が重なっています',
  invalid_time_range: '終了は開始より後の時刻にしてください',
};

export interface WeeklySubmission {
  staffId: string;
  days: Array<{ weekday: unknown; enabled: boolean; start: unknown; end: unknown }>;
}

/** 毎週の受付時間を保存する（受付する曜日だけを送り、残りは休み） */
export async function saveWeeklyHours(c: Context, staff: AuthenticatedStaff, input: WeeklySubmission): Promise<void> {
  const account = await requireActionAccount(c, staff);
  const errors: Record<string, string> = {};
  const rules: Array<{ weekday: number; start_time: string; end_time: string }> = [];
  const seen = new Set<number>();
  input.days.forEach((day, i) => {
    const weekday = day.weekday;
    if (typeof weekday !== 'number' || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || seen.has(weekday)) {
      return failAction(400, '曜日の値が正しくありません。画面を開き直してください');
    }
    seen.add(weekday);
    if (!day.enabled) return;
    const name = weekdayName(weekday);
    const start = typeof day.start === 'string' ? day.start : '';
    const end = typeof day.end === 'string' ? day.end : '';
    if (!HHMM.test(start)) errors[`days.${i}.start`] = `${name}の開始時刻を、時と分で入力してください`;
    if (!HHMM.test(end)) errors[`days.${i}.end`] = `${name}の終了時刻を、時と分で入力してください`;
    if (HHMM.test(start) && HHMM.test(end)) {
      if (start >= end) errors[`days.${i}.end`] = `${name}の終了は、開始より後の時刻にしてください`;
      else rules.push({ weekday, start_time: start, end_time: end });
    }
  });
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);
  rules.sort((a, b) => a.weekday - b.weekday);
  const result = await call(c, staff, account.id, putAvailabilityRules, 'PUT', '/staff/:id/availability-rules', { id: input.staffId }, { rules });
  ensureOk(result, RULE_ERRORS, '受付時間を保存できませんでした');
}

const CALENDAR_ERRORS: Record<string, string> = {
  ...COMMON_ERRORS,
  invalid_calendar_id: 'カレンダー ID を入力してください（1024字以内、改行なし）',
  service_account_not_configured: 'サービスアカウントが設定されていません。管理者に設定を依頼してください',
  calendar_not_accessible: 'このカレンダーを読み取れませんでした。カレンダーの ID と、サービスアカウントへの「予定の変更」権限での共有を確認してください',
};

/** サービスアカウント方式で接続する。Google に1分の空き時間を問い合わせて確かめてから保存される */
export async function connectServiceAccountCalendar(c: Context, staff: AuthenticatedStaff, staffId: string, calendarId: string): Promise<void> {
  const account = await requireActionAccount(c, staff);
  const result = await call(c, staff, account.id, putStaffCalendar, 'PUT', '/staff/:id/google-calendar', { id: staffId }, { calendar_id: calendarId });
  ensureOk(result, CALENDAR_ERRORS, 'Google カレンダーに接続できませんでした');
}

/** 連携を解除する（OAuth ならトークンの失効も管理 API が行う）。失敗は呼び出し元で画面に出る */
export async function disconnectCalendar(c: Context, staff: AuthenticatedStaff, staffId: string): Promise<void> {
  const account = await requireActionAccount(c, staff);
  const result = await call(c, staff, account.id, deleteStaffCalendar, 'DELETE', '/staff/:id/google-calendar', { id: staffId });
  ensureOk(result, CALENDAR_ERRORS, 'Google カレンダーの連携を解除できませんでした');
}

/** 応急枠を1件消す。ID はそのスタッフの行だけに効く（管理 API の SQL が staff_id も条件にする） */
export async function removeShift(c: Context, staff: AuthenticatedStaff, staffId: string, shiftId: string): Promise<void> {
  const account = await requireActionAccount(c, staff);
  const result = await call(c, staff, account.id, deleteShift, 'DELETE', '/staff/:id/shifts/:shiftId', { id: staffId, shiftId });
  ensureOk(result, COMMON_ERRORS, '応急枠を削除できませんでした');
}

/**
 * Google の認可 URL を作る。接続の保存は Google から戻った先（公開の callback）が行う。
 * 認可 URL 以外が返ってきたときは、転送せずに失敗にする。
 */
export async function googleAuthorizationUrl(c: Context, staff: AuthenticatedStaff, staffId: string): Promise<string> {
  const account = await requireActionAccount(c, staff);
  const result: InvokeResult<{ authorization_url?: string }> = await call(c, staff, account.id, oauthStart, 'POST', '/staff/:id/google-calendar/oauth/start', { id: staffId });
  const url = result.ok ? result.data?.authorization_url : undefined;
  if (!url || !url.startsWith('https://accounts.google.com/')) {
    throw new Error(result.error ?? 'authorization_url_missing');
  }
  return url;
}
