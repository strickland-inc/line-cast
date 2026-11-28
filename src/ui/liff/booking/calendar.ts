// `?page=book` の月のカレンダーと日時の表示（端末の時刻で数える）

export interface Slot {
  startAt: string;
  endAt: string;
  available: boolean;
}

export interface CalendarDay {
  /** YYYY-MM-DD */
  key: string;
  day: number;
  /** 0 = 日曜 */
  weekday: number;
  past: boolean;
  today: boolean;
}

export function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 週ごとの行。月の前後の空きは null */
export function buildMonth(year: number, month: number, now: Date): Array<Array<CalendarDay | null>> {
  const first = new Date(year, month, 1).getDay();
  const count = new Date(year, month + 1, 0).getDate();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const cells: Array<CalendarDay | null> = Array.from({ length: first }, () => null);
  for (let day = 1; day <= count; day++) {
    const date = new Date(year, month, day);
    cells.push({
      key: dateKey(year, month, day),
      day,
      weekday: date.getDay(),
      past: date < today,
      today: date.getTime() === today.getTime(),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: Array<Array<CalendarDay | null>> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export function formatDateJa(key: string): string {
  const d = new Date(`${key}T00:00:00`);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAYS[d.getDay()]})`;
}
