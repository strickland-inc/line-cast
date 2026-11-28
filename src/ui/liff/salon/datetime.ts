// 日付はすべて JST の `YYYY-MM-DD` で扱う。Worker が受けるのは UTC の ISO なので、送る直前（jstStartsAtIso）で変える。
const JST_OFFSET_MS = 9 * 3600_000;
const WEEKDAYS = "日月火水木金土";

export function jstToday(now: number = Date.now()): string {
  return new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
}

/** 例 `12月1日(火)` */
export function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${weekdayOf(date)})`;
}

/** 例 `12/1(火)`。週の範囲の表示に使う */
export function formatDateShort(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${weekdayOf(date)})`;
}

export function jstStartsAtIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+09:00`).toISOString();
}

/** UTC の ISO を JST の `2026年12月1日(火) 10:00` にする */
export function formatStartsAt(utcIso: string): string {
  const jst = new Date(new Date(utcIso).getTime() + JST_OFFSET_MS).toISOString();
  const date = jst.slice(0, 10);
  return `${date.slice(0, 4)}年${formatDate(date)} ${jst.slice(11, 16)}`;
}

export function formatYen(amount: number): string {
  return `¥${amount.toLocaleString("ja-JP")}`;
}
