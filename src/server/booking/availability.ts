// サロン予約の空き枠。
// 1. メニュー（スタッフ別の所要時間の上書きを反映）
// 2. スタッフ（指定が無ければ「指名なし可」を先に、sort_order 順）
// 3. 日ごとの勤務時間 = その日の staff_shifts、無ければ staff_availability_rules の曜日の行
// 4. 予定 = D1 の requested・confirmed（starts_at〜block_ends_at）と Google の FreeBusy
// 5. 30 分刻みで、所要時間 + 後バッファが収まり、now + リードタイムより後の開始時刻
// 6. Google の接続があるスタッフで FreeBusy が失敗したら、そのスタッフの枠を空にする（fail closed）
// 時刻は JST（+09:00 固定）で計算する。bookings の時刻は UTC の ISO（Z）。
import { db, sql } from 'void/db';
import { getStaffGoogleBusy, type GoogleCredentials } from '../calendar';
import { rawSql } from '../mileage/raw';

export const SLOT_GRANULARITY_MINUTES = 30;
export const DEFAULT_MIN_LEAD_TIME_MINUTES = 60;
export const DEFAULT_REMINDER_HOURS_BEFORE = 2;
const JST_OFFSET_MS = 9 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export interface Interval {
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface AvailabilitySlot {
  date: string; // YYYY-MM-DD JST
  start: string; // HH:MM JST
  end: string;
}

export interface AvailabilityByStaff {
  staff_id: string;
  display_name: string;
  slots: AvailabilitySlot[];
  /** 勤務時間が1つでもあるか（「未設定」と「満席」を見分ける） */
  has_working_hours: boolean;
}

export interface CalendarSyncState {
  staff_id: string;
  configured: boolean;
  ok: boolean;
  error?: 'unavailable';
}

export interface AvailabilityResult {
  by_staff: AvailabilityByStaff[];
  calendar_sync: CalendarSyncState[];
}

export interface GetAvailabilityParams {
  lineAccountId: string;
  menuId: string;
  staffId?: string;
  from: string; // YYYY-MM-DD JST
  to: string;
  now: Date;
  minLeadTimeMinutes: number;
  credentials?: GoogleCredentials;
}

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function fromMin(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

export function jstDate(d: Date): string {
  return new Date(d.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function jstHHMM(d: Date): string {
  return new Date(d.getTime() + JST_OFFSET_MS).toISOString().slice(11, 16);
}

export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** 勤務時間から予定を引き、刻みごとの開始時刻を返す（純粋な関数） */
export function computeSlots(input: {
  working: Interval[];
  busy: Interval[];
  menu: { duration_minutes: number; buffer_after_minutes: number };
  granularityMinutes: number;
}): Interval[] {
  let free = input.working.map((w) => ({ start: toMin(w.start), end: toMin(w.end) }));
  for (const b of input.busy) {
    const bs = toMin(b.start);
    const be = toMin(b.end);
    free = free.flatMap((iv) => {
      if (be <= iv.start || bs >= iv.end) return [iv];
      const parts: { start: number; end: number }[] = [];
      if (bs > iv.start) parts.push({ start: iv.start, end: Math.min(bs, iv.end) });
      if (be < iv.end) parts.push({ start: Math.max(be, iv.start), end: iv.end });
      return parts;
    });
  }
  const occupy = input.menu.duration_minutes + input.menu.buffer_after_minutes;
  const out: Interval[] = [];
  for (const iv of free) {
    let t = Math.max(Math.ceil(iv.start / input.granularityMinutes) * input.granularityMinutes, iv.start);
    while (t + occupy <= iv.end) {
      out.push({ start: fromMin(t), end: fromMin(t + input.menu.duration_minutes) });
      t += input.granularityMinutes;
    }
  }
  return out;
}

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Google の予定（ISO）を、JST のその日の HH:MM の区間に切り出す */
function googleBusyForDate(intervals: Array<{ start: string; end: string }>, date: string): Interval[] {
  const dayStart = new Date(`${date}T00:00:00+09:00`).getTime();
  const dayEnd = dayStart + DAY_MS;
  return intervals.flatMap((i) => {
    const s = Math.max(new Date(i.start).getTime(), dayStart);
    const e = Math.min(new Date(i.end).getTime(), dayEnd);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return [];
    return [{ start: fromMin(Math.floor((s - dayStart) / 60_000)), end: fromMin(Math.ceil((e - dayStart) / 60_000)) }];
  });
}

export async function getAvailability(params: GetAvailabilityParams): Promise<AvailabilityResult> {
  const menu = await db.get<{ duration_minutes: number; buffer_after_minutes: number; override_duration: number | null }>(sql`
    SELECT m.duration_minutes, m.buffer_after_minutes, sm.override_duration_minutes AS override_duration
      FROM menus m
      LEFT JOIN staff_menus sm ON sm.menu_id = m.id AND sm.staff_id = ${params.staffId ?? ''}
     WHERE m.id = ${params.menuId} AND m.line_account_id = ${params.lineAccountId}
       AND m.deleted_at IS NULL AND m.is_active = 1`);
  if (!menu) return { by_staff: [], calendar_sync: [] };

  const staffRows = params.staffId
    ? await db.all<{ id: string; display_name: string }>(sql`
        SELECT s.id, s.display_name FROM staff s
          INNER JOIN staff_menus sm ON sm.staff_id = s.id AND sm.menu_id = ${params.menuId} AND sm.is_offered = 1
         WHERE s.line_account_id = ${params.lineAccountId} AND s.is_active = 1 AND s.deleted_at IS NULL AND s.id = ${params.staffId}`)
    : await db.all<{ id: string; display_name: string }>(sql`
        SELECT s.id, s.display_name FROM staff s
          INNER JOIN staff_menus sm ON sm.staff_id = s.id AND sm.menu_id = ${params.menuId} AND sm.is_offered = 1
         WHERE s.line_account_id = ${params.lineAccountId} AND s.is_active = 1 AND s.deleted_at IS NULL
         ORDER BY s.is_designation_optional DESC, s.sort_order ASC`);
  if (staffRows.length === 0) return { by_staff: [], calendar_sync: [] };

  const staffIds = staffRows.map((s) => s.id);
  const marks = staffIds.map(() => '?').join(',');
  const shifts = await db.all<{ staff_id: string; work_date: string; start_time: string; end_time: string }>(
    rawSql(
      `SELECT staff_id, work_date, start_time, end_time FROM staff_shifts
        WHERE staff_id IN (${marks}) AND work_date BETWEEN ? AND ?`,
      [...staffIds, params.from, params.to],
    ),
  );
  const rules = await db.all<{ staff_id: string; weekday: number; start_time: string; end_time: string }>(
    rawSql(`SELECT staff_id, weekday, start_time, end_time FROM staff_availability_rules WHERE staff_id IN (${marks}) AND is_active = 1`, staffIds),
  );
  // 粗い範囲: from の前日 00:00Z から to の翌日 00:00Z まで
  const rangeStart = new Date(`${params.from}T00:00:00Z`);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - 1);
  const rangeEnd = new Date(`${params.to}T00:00:00Z`);
  rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);
  const bookings = await db.all<{ staff_id: string; starts_at: string; block_ends_at: string }>(
    rawSql(
      `SELECT staff_id, starts_at, block_ends_at FROM bookings
        WHERE staff_id IN (${marks}) AND status IN ('requested','confirmed') AND starts_at < ? AND block_ends_at > ?`,
      [...staffIds, rangeEnd.toISOString(), rangeStart.toISOString()],
    ),
  );

  const menuForCalc = {
    duration_minutes: menu.override_duration ?? menu.duration_minutes,
    buffer_after_minutes: menu.buffer_after_minutes,
  };
  const minLeadAt = params.now.getTime() + params.minLeadTimeMinutes * 60_000;
  const timeMin = new Date(`${params.from}T00:00:00+09:00`).toISOString();
  const timeMax = new Date(new Date(`${params.to}T00:00:00+09:00`).getTime() + DAY_MS).toISOString();

  const googleBusy = new Map<string, Array<{ start: string; end: string }> | null>();
  const calendarSync: CalendarSyncState[] = [];
  for (const s of staffRows) {
    try {
      const busy = await getStaffGoogleBusy({
        lineAccountId: params.lineAccountId,
        staffId: s.id,
        timeMin,
        timeMax,
        credentials: params.credentials,
      });
      googleBusy.set(s.id, busy);
      calendarSync.push({ staff_id: s.id, configured: busy !== null, ok: true });
    } catch (error) {
      // 接続があるのに Google が読めないときは枠を出さない。出すと二重予約になりうる
      console.error(`[booking] Google Calendar availability failed for staff=${s.id}`, error);
      googleBusy.set(s.id, []);
      calendarSync.push({ staff_id: s.id, configured: true, ok: false, error: 'unavailable' });
    }
  }

  const dates = eachDate(params.from, params.to);
  const byStaff: AvailabilityByStaff[] = [];
  for (const s of staffRows) {
    const slots: AvailabilitySlot[] = [];
    const hasWorkingHours = shifts.some((r) => r.staff_id === s.id) || rules.some((r) => r.staff_id === s.id);
    const sync = calendarSync.find((x) => x.staff_id === s.id);
    if (sync?.configured && !sync.ok) {
      byStaff.push({ staff_id: s.id, display_name: s.display_name, slots, has_working_hours: hasWorkingHours });
      continue;
    }
    for (const date of dates) {
      const working =
        shifts.find((r) => r.staff_id === s.id && r.work_date === date) ??
        rules.find((r) => r.staff_id === s.id && r.weekday === weekdayOf(date));
      if (!working) continue;
      const busy: Interval[] = bookings
        .filter((b) => b.staff_id === s.id && jstDate(new Date(b.starts_at)) === date)
        .map((b) => ({ start: jstHHMM(new Date(b.starts_at)), end: jstHHMM(new Date(b.block_ends_at)) }));
      const fromGoogle = googleBusy.get(s.id);
      if (fromGoogle) busy.push(...googleBusyForDate(fromGoogle, date));
      for (const slot of computeSlots({
        working: [{ start: working.start_time, end: working.end_time }],
        busy,
        menu: menuForCalc,
        granularityMinutes: SLOT_GRANULARITY_MINUTES,
      })) {
        if (new Date(`${date}T${slot.start}:00+09:00`).getTime() < minLeadAt) continue;
        slots.push({ date, start: slot.start, end: slot.end });
      }
    }
    byStaff.push({ staff_id: s.id, display_name: s.display_name, slots, has_working_hours: hasWorkingHours });
  }
  return { by_staff: byStaff, calendar_sync: calendarSync };
}

/** 空き枠の中に、その開始時刻（UTC の ISO）があるか */
export function slotMatches(result: AvailabilityResult, staffId: string, startsAtIso: string): boolean {
  const start = new Date(startsAtIso);
  const date = jstDate(start);
  const hhmm = jstHHMM(start);
  return Boolean(result.by_staff.find((s) => s.staff_id === staffId)?.slots.some((slot) => slot.date === date && slot.start === hhmm));
}
