// 送り方の揺らぎ。
// 不可視文字の位置と種類はバッチの番号だけで決まる。retry key は揺らいだ後の本文から作るので、
// ここを変えると再送のときの key が変わり、LINE が二重送信を止められなくなる。
import type { Message } from '../line/types';

export function addJitter(baseMs: number, rangeMs: number, random: () => number = Math.random): number {
  return baseMs + Math.floor(random() * rangeMs);
}

const INVISIBLE_CHARS = ['​', '‌', '‍', '﻿'] as const;

/** batchIndex 番目のバッチの本文。`(index*7+3) % 長さ` の位置に不可視文字を1つ入れる */
export function addMessageVariation(text: string, index: number): string {
  if (text.length === 0) return text;
  const char = INVISIBLE_CHARS[index % INVISIBLE_CHARS.length]!;
  const position = (index * 7 + 3) % Math.max(text.length, 1);
  return text.slice(0, position) + char + text.slice(position);
}

/**
 * 一斉配信のバッチのメッセージ。2バッチ以上のときだけ、text のメッセージに不可視文字を入れる。
 * Flex・画像は変えない。
 */
export function varyBatchMessages(messages: Message[], batchIndex: number, totalBatches: number): Message[] {
  if (totalBatches <= 1) return messages;
  return messages.map((m) => (m.type === 'text' ? { ...m, text: addMessageVariation(m.text, batchIndex) } : m));
}

/**
 * multicast のバッチの前に待つ時間（batchIndex 0 は待たない前提）。
 * 対象 100 人以下は 100〜500ms。それより多いと `min(20秒/(バッチ数-1), 5秒)` に最大 20%（上限 500ms）を足す。
 */
export function calculateStaggerDelay(totalMessages: number, _batchIndex: number, random: () => number = Math.random): number {
  const MAX_TOTAL_DELAY_MS = 20_000;
  const totalBatches = Math.ceil(totalMessages / 500);
  if (totalMessages <= 100) return addJitter(100, 400, random);
  const slots = Math.max(totalBatches - 1, 1);
  const base = Math.min(Math.floor(MAX_TOTAL_DELAY_MS / slots), 5000);
  return addJitter(base, Math.min(base * 0.2, 500), random);
}

/** シナリオの次の予定時刻に −5〜+4 分の揺らぎを足す */
export function jitterDeliveryTime(scheduledAt: Date, random: () => number = Math.random): Date {
  const minutes = Math.floor(random() * 10) - 5;
  return new Date(scheduledAt.getTime() + minutes * 60_000);
}

/** シナリオ・リマインダの1件ごとの間隔（50〜250ms） */
export function deliveryGapMs(random: () => number = Math.random): number {
  return addJitter(50, 200, random);
}
