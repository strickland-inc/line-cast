// LINE の `X-Line-Retry-Key`（UUID の形）。同じ送信の再送には同じ key を付け、LINE に二重送信させない。
// LINE が key を覚えるのは 24 時間（LINE の仕様）。

/** prefix と部品から決まる UUID（v5 の形）。同じ入力なら同じ値になる */
export async function uuidFromParts(prefix: string, parts: readonly string[]): Promise<string> {
  const input = new TextEncoder().encode(`${prefix}${parts.join('\u001f')}`);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 一斉配信の key。line-harness-oss と同じ値になるので、切り替えの前後で同じ配信を再開しても、LINE が 409 で受け流す。
 * 部品は同じ順に渡す（例: `broadcast.id, 'queued-multicast', 友だち id 群, 本文`）。
 */
export function createBroadcastRetryKey(...parts: string[]): Promise<string> {
  return uuidFromParts('line-harness:broadcast:', parts);
}

/**
 * シナリオのステップの key。
 * 登録（friend_scenarios.id）、ステップ、そのステップの予定時刻（next_delivery_at）で決まる。
 * claim のあとに落ちて 5 分後に送り直しても、予定時刻は変わらないので同じ key になる。
 * 分岐で同じステップに戻ったときは予定時刻が変わるので、別の送信として届く。
 */
export function scenarioStepRetryKey(input: {
  friendScenarioId: string;
  stepId: string;
  scheduledAt: string | null;
}): Promise<string> {
  return uuidFromParts('linecast:scenario-step:', [input.friendScenarioId, input.stepId, input.scheduledAt ?? '']);
}
