const JST_OFFSET_MS = 9 * 60 * 60_000;
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

interface JstParts {
  y: string;
  mo: string;
  d: string;
  h: string;
  mi: string;
}

export function jstParts(value: string | null | undefined): JstParts | null {
  if (!value) return null;
  const m = LOCAL_RE.exec(value.trim());
  if (m && (!m[7] || m[7] === '+09:00' || m[7] === '+0900')) {
    return { y: m[1]!, mo: m[2]!, d: m[3]!, h: m[4]!, mi: m[5]! };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const iso = new Date(date.getTime() + JST_OFFSET_MS).toISOString();
  return { y: iso.slice(0, 4), mo: iso.slice(5, 7), d: iso.slice(8, 10), h: iso.slice(11, 13), mi: iso.slice(14, 16) };
}

export function formatDateTime(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d} ${p.h}:${p.mi}` : '—';
}

export function formatDate(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d}` : '—';
}

export function toDatetimeLocal(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}` : '';
}

export function fromDatetimeLocal(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value.trim());
  return m ? `${m[1]}T${m[2]}:00.000+09:00` : null;
}

export function nowDatetimeLocal(now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 16);
}

const numberFormat = new Intl.NumberFormat('ja-JP');

export function formatNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? numberFormat.format(value) : '—';
}

export function formatRate(rate: number | null | undefined): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '—';
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

export function formatMinutes(total: number): string {
  const sign = total < 0 ? '-' : '';
  let rest = Math.abs(Math.trunc(total));
  const days = Math.floor(rest / 1440);
  rest -= days * 1440;
  const hours = Math.floor(rest / 60);
  const minutes = rest - hours * 60;
  const parts = [days ? `${days}日` : '', hours ? `${hours}時間` : '', minutes ? `${minutes}分` : ''].filter(Boolean);
  return parts.length ? sign + parts.join('') : '0分';
}
