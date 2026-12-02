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

export const MAX_OVERRIDE_MINUTES = 1440;
export const MAX_OVERRIDE_PRICE = 10_000_000;

export type ParsedOverride = { ok: true; value: number | null } | { ok: false };

export function parseOverride(raw: unknown, min: number, max: number): ParsedOverride {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : null;
  if (text === null) return { ok: false };
  if (text === '') return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false };
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= min && n <= max ? { ok: true, value: n } : { ok: false };
}

export const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export const DEFAULT_START = '10:00';
export const DEFAULT_END = '19:00';

export interface DayHours {
  weekday: number;
  enabled: boolean;
  start: string;
  end: string;
}

export function defaultWeekly(): DayHours[] {
  return WEEKDAY_LABELS.map((_, weekday) => ({ weekday, enabled: weekday !== 0, start: DEFAULT_START, end: DEFAULT_END }));
}

export interface AvailabilityRule {
  weekday: number;
  start_time: string;
  end_time: string;
  is_active: number;
}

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

export function weekdayName(weekday: number): string {
  return `${WEEKDAY_LABELS[weekday] ?? '?'}曜日`;
}

export interface ShiftRow {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
}

export interface CalendarConnectionView {
  calendar_id: string;
  auth_type: string;
  last_verified_at: string | null;
  last_error: string | null;
}

export interface GoogleView {
  connection: CalendarConnectionView | null;
  oauthReady: boolean;
  oauthBlockedReason: string | null;
  serviceAccount: { configured: boolean; email: string | null };
}
