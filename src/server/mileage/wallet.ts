// 友だちのマイルの読み取り。残高と履歴。
// 財布は friends.user_id で束ねる。結び付いていない友だちは、その行だけの財布。
import { db, sql } from 'void/db';
import { DEFAULT_MILEAGE_PROGRAM_ID, ensureBuiltInProgram } from './events';
import type { MileageEntryStatus, MileageEntryType } from './ledger';

/** `ml`（mileage_ledger）と `identity`（その友だちの user_id）が要る。値は friendId を1つ取る */
export function mileageWalletScope(friendId: string) {
  return sql`(
    ml.beneficiary_friend_id = ${friendId}
    OR (identity.user_id IS NOT NULL AND (
      ml.beneficiary_user_id = identity.user_id
      OR ml.beneficiary_friend_id IN (SELECT linked.id FROM friends linked WHERE linked.user_id = identity.user_id)
    ))
  )`;
}

export interface MileageSummary {
  programId: string;
  programName: string;
  available: number;
  pending: number;
  lifetimeEarned: number;
  spent: number;
}

export async function getMileageSummaryForFriend(friendId: string, programId = DEFAULT_MILEAGE_PROGRAM_ID): Promise<MileageSummary> {
  await ensureBuiltInProgram(programId);
  const row = await db.get<{ program_name: string; available: number; pending: number; lifetime_earned: number; spent: number }>(sql`
    WITH identity AS (SELECT user_id FROM friends WHERE id = ${friendId})
    SELECT mp.name AS program_name,
           COALESCE(SUM(CASE WHEN ml.status = 'available' THEN ml.amount ELSE 0 END), 0) AS available,
           COALESCE(SUM(CASE WHEN ml.status = 'pending' THEN ml.amount ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN ml.entry_type = 'grant' AND ml.amount > 0 THEN ml.amount ELSE 0 END), 0) AS lifetime_earned,
           COALESCE(-SUM(CASE WHEN ml.entry_type = 'spend' AND ml.amount < 0 THEN ml.amount ELSE 0 END), 0) AS spent
      FROM mileage_programs mp
      LEFT JOIN identity ON 1 = 1
      LEFT JOIN mileage_ledger ml ON ml.program_id = mp.id AND ${mileageWalletScope(friendId)}
     WHERE mp.id = ${programId}
     GROUP BY mp.id, mp.name`);
  if (!row) throw new Error(`Mileage program not found: ${programId}`);
  return {
    programId,
    programName: row.program_name,
    available: Number(row.available),
    pending: Number(row.pending),
    lifetimeEarned: Number(row.lifetime_earned),
    spent: Number(row.spent),
  };
}

export interface MileageHistoryItem {
  id: string;
  entryType: MileageEntryType;
  status: MileageEntryStatus;
  amount: number;
  reason: string;
  source: string;
  sourceEventId: string | null;
  occurredAt: string;
}

export async function getMileageHistoryForFriend(friendId: string, limit: number, programId = DEFAULT_MILEAGE_PROGRAM_ID): Promise<MileageHistoryItem[]> {
  await ensureBuiltInProgram(programId);
  const rows = await db.all<{
    id: string;
    entry_type: MileageEntryType;
    status: MileageEntryStatus;
    amount: number;
    reason: string;
    source: string;
    source_event_id: string | null;
    occurred_at: string;
  }>(sql`
    WITH identity AS (SELECT user_id FROM friends WHERE id = ${friendId})
    SELECT ml.id, ml.entry_type, ml.status, ml.amount, ml.reason, ml.source, ml.source_event_id, ml.occurred_at
      FROM mileage_ledger ml
      LEFT JOIN identity ON 1 = 1
     WHERE ml.program_id = ${programId} AND ${mileageWalletScope(friendId)}
     ORDER BY ml.occurred_at DESC, ml.created_at DESC, ml.id DESC
     LIMIT ${Math.min(100, Math.max(1, limit))}`);
  return rows.map((r) => ({
    id: r.id,
    entryType: r.entry_type,
    status: r.status,
    amount: r.amount,
    reason: r.reason,
    source: r.source,
    sourceEventId: r.source_event_id,
    occurredAt: r.occurred_at,
  }));
}

export interface FriendMileage {
  summary: MileageSummary;
  history: MileageHistoryItem[];
}

/** 友だちの残高と、新しい順の履歴（最大 limit 件、1〜100） */
export async function getFriendMileage(
  friendId: string,
  options: { limit?: number; programId?: string } = {},
): Promise<FriendMileage> {
  const programId = options.programId ?? DEFAULT_MILEAGE_PROGRAM_ID;
  const [summary, history] = await Promise.all([
    getMileageSummaryForFriend(friendId, programId),
    getMileageHistoryForFriend(friendId, options.limit ?? 20, programId),
  ]);
  return { summary, history };
}
