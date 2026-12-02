const DIGITS = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/;

interface Parts {
  y: string;
  mo: string;
  d: string;
  h: string;
  mi: string;
}

function jstParts(value: string): Parts | null {
  const trimmed = value.trim();
  if (HAS_ZONE.test(trimmed) && !trimmed.endsWith('+09:00')) {
    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) return null;
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    const iso = jst.toISOString();
    return { y: iso.slice(0, 4), mo: iso.slice(5, 7), d: iso.slice(8, 10), h: iso.slice(11, 13), mi: iso.slice(14, 16) };
  }
  const m = DIGITS.exec(trimmed);
  if (!m) return null;
  return { y: m[1]!, mo: m[2]!, d: m[3]!, h: m[4] ?? '00', mi: m[5] ?? '00' };
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d} ${p.h}:${p.mi}` : '—';
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d}` : '—';
}

export function machineDateTime(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const p = jstParts(value);
  return p ? `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}+09:00` : undefined;
}

export function toEpochMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const p = jstParts(value);
  if (!p) return null;
  return Date.parse(`${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}:00+09:00`);
}

const countFormat = new Intl.NumberFormat('ja-JP');

export function formatCount(value: number | null | undefined): string {
  return countFormat.format(Number.isFinite(value) ? (value as number) : 0);
}

export function formatYen(value: number | null | undefined): string {
  return `¥${countFormat.format(Math.round(Number.isFinite(value) ? (value as number) : 0))}`;
}

export function formatRate(numerator: number, denominator: number, digits = 1): string {
  if (!denominator) return '—';
  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
}

export function formatElapsed(fromMs: number | null, nowMs: number): string {
  if (fromMs === null) return '—';
  const minutes = Math.floor((nowMs - fromMs) / 60000);
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  return `${Math.floor(hours / 24)}日前`;
}

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${Math.max(0, Math.floor(minutes))}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間`;
  return `${Math.floor(hours / 24)}日`;
}

export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : '—';
}
