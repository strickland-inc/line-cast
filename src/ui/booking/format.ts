const JST_OFFSET_MS = 9 * 60 * 60_000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export function jstParts(value: string | null | undefined) {
  if (!value) return null;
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
    ymd: j.toISOString().slice(0, 10),
    hm: j.toISOString().slice(11, 16),
  };
}

export function formatJstDateTime(value: string | null | undefined, fallback = '—'): string {
  const p = jstParts(value);
  if (!p) return fallback;
  return `${p.year}/${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}（${p.weekday}） ${p.hm}`;
}

export function formatJstDate(value: string | null | undefined, fallback = '—'): string {
  const p = jstParts(value);
  if (!p) return fallback;
  return `${p.year}/${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}（${p.weekday}）`;
}

export function formatJstRange(start: string | null | undefined, end: string | null | undefined): string {
  const s = jstParts(start);
  const e = jstParts(end);
  if (!s) return '—';
  return e ? `${s.hm}〜${e.hm}` : s.hm;
}

export function isoOf(value: string | null | undefined): string | undefined {
  return jstParts(value)?.date.toISOString();
}

export function jstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function formatYen(value: number | null | undefined): string {
  if (value == null || value === 0) return '';
  return `${value.toLocaleString('ja-JP')}円`;
}

export function jstToUtcIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+09:00`).toISOString();
}
