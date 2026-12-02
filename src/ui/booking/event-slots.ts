export interface TimePattern {
  start: string;
  end: string;
}

export interface BulkSlotInput {
  startDate: string;
  endDate: string;
  weekdays: number[];
  timePatterns: TimePattern[];
  capacity: number | null;
}

export interface GeneratedSlot {
  starts_at: string;
  ends_at: string;
  capacity: number | null;
}

export const MAX_BULK_SLOTS = 500;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function jstSlotIso(date: string, hhmm: string): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, d, h - 9, m)).toISOString();
}

export function generateBulkSlots(input: BulkSlotInput): GeneratedSlot[] {
  const out: GeneratedSlot[] = [];
  if (!DATE.test(input.startDate) || !DATE.test(input.endDate)) return out;
  const start = Date.parse(`${input.startDate}T00:00:00Z`);
  const end = Date.parse(`${input.endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) return out;
  const patterns = input.timePatterns.filter((p) => HHMM.test(p.start) && HHMM.test(p.end) && p.start < p.end);
  for (let t = start; t <= end; t += 86_400_000) {
    const day = new Date(t);
    if (!input.weekdays.includes(day.getUTCDay())) continue;
    const date = day.toISOString().slice(0, 10);
    for (const p of patterns) {
      out.push({ starts_at: jstSlotIso(date, p.start), ends_at: jstSlotIso(date, p.end), capacity: input.capacity });
      if (out.length > MAX_BULK_SLOTS) return out;
    }
  }
  return out;
}
