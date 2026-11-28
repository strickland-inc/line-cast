// 予約とイベントの画面の日時の書き方。表示はすべて日本時間（JST）。
const JST_OFFSET_MS = 9 * 60 * 60_000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** 時刻を JST の年・月・日・曜日・時・分に分ける。読めなければ null */
export function jstParts(value: string | null | undefined) {
  if (!value) return null;
  // `…+09:00` も `…Z` も、オフセットの無い JST の文字列（DB の形）も受ける
  const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const date = new Date(hasZone ? value : `${value.replace(' ', 'T')}+09:00`);
  if (Number.isNaN(date.getTime())) return null;
  const j = new Date(date.getTime() + JST_OFFSET_MS);
  return {
    date,
    year: j.getUTCFullYear(),
    month: j.getUTCMonth() + 1,
    day: j.getUTCDate(),
    weekday: WEEKDAYS[j.getUTCDay()]!,
    hour: j.getUTCHours(),
    minute: j.getUTCMinutes(),
    /** YYYY-MM-DD（JST） */
    ymd: j.toISOString().slice(0, 10),
    /** HH:MM（JST） */
    hm: j.toISOString().slice(11, 16),
  };
}

/** 2026/11/26（木） 14:00 */
export function formatJstDateTime(value: string | null | undefined, fallback = '—'): string {
  const p = jstParts(value);
  if (!p) return fallback;
  return `${p.year}/${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}（${p.weekday}） ${p.hm}`;
}

/** 2026/11/26（木） */
export function formatJstDate(value: string | null | undefined, fallback = '—'): string {
  const p = jstParts(value);
  if (!p) return fallback;
  return `${p.year}/${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}（${p.weekday}）`;
}

/** 14:00〜15:00 */
export function formatJstRange(start: string | null | undefined, end: string | null | undefined): string {
  const s = jstParts(start);
  const e = jstParts(end);
  if (!s) return '—';
  return e ? `${s.hm}〜${e.hm}` : s.hm;
}

/** `<time dateTime>` に入れる ISO。読めなければ undefined */
export function isoOf(value: string | null | undefined): string | undefined {
  return jstParts(value)?.date.toISOString();
}

/** 今日の YYYY-MM-DD（JST） */
export function jstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 1,200円。0 や null は空文字 */
export function formatYen(value: number | null | undefined): string {
  if (value == null || value === 0) return '';
  return `${value.toLocaleString('ja-JP')}円`;
}

/** JST の日付と HH:MM を UTC の ISO に */
export function jstToUtcIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+09:00`).toISOString();
}
