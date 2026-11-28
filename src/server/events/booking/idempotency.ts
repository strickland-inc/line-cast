// イベント予約の Idempotency-Key。
// 最初に response_status = 0 の行を INSERT OR IGNORE で入れ、入れられた要求だけが処理を進める。
// 既にある行が 0 なら処理中（429）、0 以外なら保存済みの応答を返す。照合は key・アカウント・友だちが一致する行だけ。
import { db, sql } from 'void/db';

export type ReservationOutcome = { kind: 'inserted' } | { kind: 'cached'; status: number; body: unknown } | { kind: 'in_progress' };

export interface IdempotencyScope {
  key: string;
  lineAccountId: string;
  friendId: string;
}

export async function reserveEventIdempotency(scope: IdempotencyScope & { ttlMinutes: number; now: Date }): Promise<ReservationOutcome> {
  const expires = new Date(scope.now.getTime() + scope.ttlMinutes * 60_000).toISOString();
  const inserted = await db.run(sql`
    INSERT OR IGNORE INTO event_booking_idempotency_keys
      (key, line_account_id, friend_id, response_status, response_body, expires_at)
    VALUES (${scope.key}, ${scope.lineAccountId}, ${scope.friendId}, 0, '', ${expires})`);
  if ((inserted.meta?.changes ?? 0) === 1) return { kind: 'inserted' };
  const row = await db.get<{ response_status: number; response_body: string; expires_at: string }>(sql`
    SELECT response_status, response_body, expires_at FROM event_booking_idempotency_keys
     WHERE key = ${scope.key} AND line_account_id = ${scope.lineAccountId} AND friend_id = ${scope.friendId}`);
  // 別の利用者の key か、期限切れの行は「新規」として処理する（最後の UPDATE は 0 行か期限が延びない）
  if (!row || new Date(row.expires_at) <= scope.now) return { kind: 'inserted' };
  if (row.response_status === 0) return { kind: 'in_progress' };
  return { kind: 'cached', status: row.response_status, body: row.response_body ? JSON.parse(row.response_body) : null };
}

export async function finalizeEventIdempotency(scope: IdempotencyScope & { status: number; body: unknown }): Promise<void> {
  await db.run(sql`
    UPDATE event_booking_idempotency_keys SET response_status = ${scope.status}, response_body = ${JSON.stringify(scope.body)}
     WHERE key = ${scope.key} AND line_account_id = ${scope.lineAccountId} AND friend_id = ${scope.friendId}`);
}

export async function purgeExpiredEventIdempotency(now: Date): Promise<number> {
  const result = await db.run(sql`DELETE FROM event_booking_idempotency_keys WHERE expires_at <= ${now.toISOString()}`);
  return result.meta?.changes ?? 0;
}
