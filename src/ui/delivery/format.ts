// 配信グループの画面で使う、日時と数の書き方。保存の時刻は JST（`…+09:00` か末尾なし）。

const JST_OFFSET_MS = 9 * 60 * 60_000;
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

interface JstParts {
  y: string;
  mo: string;
  d: string;
  h: string;
  mi: string;
}

/** 保存の時刻を JST の年月日と時分に分ける。読めなければ null */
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

/** 「2026/11/26 10:00」。読めなければ「—」 */
export function formatDateTime(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d} ${p.h}:${p.mi}` : '—';
}

/** 「2026/11/26」 */
export function formatDate(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}/${p.mo}/${p.d}` : '—';
}

/** `<input type="datetime-local">` の値（JST）。読めなければ空 */
export function toDatetimeLocal(value: string | null | undefined): string {
  const p = jstParts(value);
  return p ? `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}` : '';
}

/** `<input type="datetime-local">` の値を JST の ISO 8601（`+09:00`）にする。空なら null */
export function fromDatetimeLocal(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value.trim());
  return m ? `${m[1]}T${m[2]}:00.000+09:00` : null;
}

/** 今の JST を datetime-local の値で */
export function nowDatetimeLocal(now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 16);
}

const numberFormat = new Intl.NumberFormat('ja-JP');

export function formatNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? numberFormat.format(value) : '—';
}

/** 0〜1 の割合を「12.3%」 */
export function formatRate(rate: number | null | undefined): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '—';
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

/** 分を「1日2時間30分」。0 は「0分」 */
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
