import type { Message } from '../line/types';

export function addJitter(baseMs: number, rangeMs: number, random: () => number = Math.random): number {
  return baseMs + Math.floor(random() * rangeMs);
}

const INVISIBLE_CHARS = ['​', '‌', '‍', '﻿'] as const;

export function addMessageVariation(text: string, index: number): string {
  if (text.length === 0) return text;
  const char = INVISIBLE_CHARS[index % INVISIBLE_CHARS.length]!;
  const position = (index * 7 + 3) % Math.max(text.length, 1);
  return text.slice(0, position) + char + text.slice(position);
}

export function varyBatchMessages(messages: Message[], batchIndex: number, totalBatches: number): Message[] {
  if (totalBatches <= 1) return messages;
  return messages.map((m) => (m.type === 'text' ? { ...m, text: addMessageVariation(m.text, batchIndex) } : m));
}

export function calculateStaggerDelay(totalMessages: number, _batchIndex: number, random: () => number = Math.random): number {
  const MAX_TOTAL_DELAY_MS = 20_000;
  const totalBatches = Math.ceil(totalMessages / 500);
  if (totalMessages <= 100) return addJitter(100, 400, random);
  const slots = Math.max(totalBatches - 1, 1);
  const base = Math.min(Math.floor(MAX_TOTAL_DELAY_MS / slots), 5000);
  return addJitter(base, Math.min(base * 0.2, 500), random);
}

export function jitterDeliveryTime(scheduledAt: Date, random: () => number = Math.random): Date {
  const minutes = Math.floor(random() * 10) - 5;
  return new Date(scheduledAt.getTime() + minutes * 60_000);
}

export function deliveryGapMs(random: () => number = Math.random): number {
  return addJitter(50, 200, random);
}
