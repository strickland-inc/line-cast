// イベントの予約枠の一括作成。入力は日本時間（JST）、出力は UTC の ISO（POST …/slots にそのまま渡す）。
// 画面から切り離した純粋な関数なので、DOM なしで試せる。

export interface TimePattern {
  /** HH:MM（JST） */
  start: string;
  end: string;
}

export interface BulkSlotInput {
  /** YYYY-MM-DD（JST） */
  startDate: string;
  /** YYYY-MM-DD（JST）。この日を含む */
  endDate: string;
  /** 0=日 … 6=土 */
  weekdays: number[];
  timePatterns: TimePattern[];
  /** null は無制限 */
  capacity: number | null;
}

export interface GeneratedSlot {
  starts_at: string;
  ends_at: string;
  capacity: number | null;
}

/** 一度に作る枠の上限（1年 × 1日数枠で足りる） */
export const MAX_BULK_SLOTS = 500;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** JST の日付と HH:MM を UTC の ISO に */
export function jstSlotIso(date: string, hhmm: string): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, d, h - 9, m)).toISOString();
}

/** 条件から枠を並べる。開始 ≥ 終了の時刻パターンと、形の崩れた入力は飛ばす */
export function generateBulkSlots(input: BulkSlotInput): GeneratedSlot[] {
  const out: GeneratedSlot[] = [];
  if (!DATE.test(input.startDate) || !DATE.test(input.endDate)) return out;
  const start = Date.parse(`${input.startDate}T00:00:00Z`);
  const end = Date.parse(`${input.endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) return out;
  const patterns = input.timePatterns.filter((p) => HHMM.test(p.start) && HHMM.test(p.end) && p.start < p.end);
  for (let t = start; t <= end; t += 86_400_000) {
    const day = new Date(t);
    // 日付は暦の日として扱う。00:00 UTC で作った日の曜日は、その日付の曜日と同じ
    if (!input.weekdays.includes(day.getUTCDay())) continue;
    const date = day.toISOString().slice(0, 10);
    for (const p of patterns) {
      out.push({ starts_at: jstSlotIso(date, p.start), ends_at: jstSlotIso(date, p.end), capacity: input.capacity });
      if (out.length > MAX_BULK_SLOTS) return out;
    }
  }
  return out;
}
