// 予約のスタッフまわりの2画面（メニューのスタッフ割当、受付時間とカレンダー）で使う、画面とサーバーが共有する純粋な処理。
// DOM にも DB にも触れないので、そのまま試せる。

// ─── メニュー × スタッフ ────────────────────────────────────────────────────

/** 1人のスタッフの、このメニューの提供状況（DB の形のまま。is_offered は 0 か 1） */
export interface MenuStaffRow {
  staff_id: string;
  name: string;
  display_name: string;
  role: string | null;
  profile_image_url: string | null;
  is_designation_optional: number;
  is_active: number;
  is_offered: number;
  override_duration_minutes: number | null;
  override_price: number | null;
}

/** 画面の入力欄の値。数字は文字のまま持ち、空欄は「基本値のまま」 */
export interface MenuStaffFormRow {
  staff_id: string;
  is_offered: boolean;
  override_duration_minutes: string;
  override_price: string;
}

export function formRowsFrom(rows: MenuStaffRow[]): MenuStaffFormRow[] {
  return rows.map((r) => ({
    staff_id: r.staff_id,
    is_offered: r.is_offered === 1,
    override_duration_minutes: r.override_duration_minutes == null ? '' : String(r.override_duration_minutes),
    override_price: r.override_price == null ? '' : String(r.override_price),
  }));
}

/** 所要分の上限（1日 = 1440分） */
export const MAX_OVERRIDE_MINUTES = 1440;
/** 料金の上限（桁あふれと打ち間違いを止める） */
export const MAX_OVERRIDE_PRICE = 10_000_000;

export type ParsedOverride = { ok: true; value: number | null } | { ok: false };

/** 上書きの欄。空欄は null（基本値のまま）。整数でない、範囲の外は ok: false */
export function parseOverride(raw: unknown, min: number, max: number): ParsedOverride {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : null;
  if (text === null) return { ok: false };
  if (text === '') return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false };
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= min && n <= max ? { ok: true, value: n } : { ok: false };
}

// ─── 毎週の受付時間 ─────────────────────────────────────────────────────────

export const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export const DEFAULT_START = '10:00';
export const DEFAULT_END = '19:00';

/** 画面の1行。曜日（0=日 … 6=土）、受付するか、開始と終了（HH:MM） */
export interface DayHours {
  weekday: number;
  enabled: boolean;
  start: string;
  end: string;
}

/** まだ何も保存していないスタッフの初期値。月〜土 10:00〜19:00、日曜は休み */
export function defaultWeekly(): DayHours[] {
  return WEEKDAY_LABELS.map((_, weekday) => ({ weekday, enabled: weekday !== 0, start: DEFAULT_START, end: DEFAULT_END }));
}

export interface AvailabilityRule {
  weekday: number;
  start_time: string;
  end_time: string;
  is_active: number;
}

/**
 * 保存済みのルールから画面の7行を作る。無効（is_active = 0）のルールは受付の時間として使われないので、休みとして出す。
 * 有効なルールが1つも無ければ初期値（保存するまでは、予約枠は出ない）
 */
export function weeklyFromRules(rules: AvailabilityRule[]): DayHours[] {
  const active = rules.filter((r) => r.is_active === 1);
  if (active.length === 0) return defaultWeekly();
  return WEEKDAY_LABELS.map((_, weekday) => {
    const rule = active.find((r) => r.weekday === weekday);
    return rule
      ? { weekday, enabled: true, start: rule.start_time, end: rule.end_time }
      : { weekday, enabled: false, start: DEFAULT_START, end: DEFAULT_END };
  });
}

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 曜日の名前（「日曜日」）。行のラベルと誤りの文に使う */
export function weekdayName(weekday: number): string {
  return `${WEEKDAY_LABELS[weekday] ?? '?'}曜日`;
}

/** 日付別の応急枠の1行 */
export interface ShiftRow {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
}

// ─── Google カレンダー ──────────────────────────────────────────────────────

export interface CalendarConnectionView {
  calendar_id: string;
  auth_type: string;
  last_verified_at: string | null;
  /** Google からの失敗の文。長いときは切る（トークンは入らない列） */
  last_error: string | null;
}

export interface GoogleView {
  connection: CalendarConnectionView | null;
  /** Google アカウントの許可で接続できるか。できなければ理由を文で持つ */
  oauthReady: boolean;
  oauthBlockedReason: string | null;
  serviceAccount: { configured: boolean; email: string | null };
}
