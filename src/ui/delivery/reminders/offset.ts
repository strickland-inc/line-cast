import { formatMinutes } from '../format';

export const MAX_OFFSET_MINUTES = 365 * 1440;

export function formatOffset(minutes: number): string {
  if (minutes === 0) return '基準時刻';
  return `${formatMinutes(Math.abs(minutes))}${minutes < 0 ? '前' : '後'}`;
}

export type OffsetDirection = 'before' | 'after';

export interface OffsetParts {
  days: number;
  hours: number;
  minutes: number;
  direction: OffsetDirection;
}

export function splitOffset(total: number): OffsetParts {
  const abs = Math.abs(Math.trunc(total));
  return { days: Math.floor(abs / 1440), hours: Math.floor((abs % 1440) / 60), minutes: abs % 60, direction: total > 0 ? 'after' : 'before' };
}

export function joinOffset({ days, hours, minutes, direction }: OffsetParts): number {
  const abs = days * 1440 + hours * 60 + minutes;
  return direction === 'before' ? -abs : abs;
}

export function firstLines(text: string, lines = 3): string {
  const all = text.split(/\r?\n/);
  return all.length > lines ? `${all.slice(0, lines).join('\n')}…` : text;
}
