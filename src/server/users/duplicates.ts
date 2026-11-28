// アカウント間の友だちの重複の統計。
// 結果を isolate のメモリに 5 分持つ（`refresh=1` で取り直す。0 件の結果は持たない）。
import { db } from 'void/db';
import { rawSql } from '../mileage/raw';
import { identityKeySql } from './identity';

/** 1 通の単価（円）。固定値 */
const MSG_UNIT_YEN = 3;
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface DuplicatesStats {
  totalFollowing: number;
  uniquePeople: number;
  friendDups: number;
  duplicateGroups: number;
  wastedPerBroadcastYen: number;
  msgUnitYen: number;
  perAccount: Array<{ accountId: string; accountName: string; friends: number; dups: number; dupRate: number }>;
  pairwiseOverlap: Array<{ fromAccountId: string; toAccountId: string; overlap: number }>;
  computedAt: string;
}

let cached: { stats: DuplicatesStats; at: number } | null = null;

export function resetDuplicatesCache(): void {
  cached = null;
}

const IDENT_CTE = `
  ident AS (
    SELECT f.id, f.line_account_id, (${identityKeySql('f')}) AS ident_key
      FROM friends f
      JOIN line_accounts la ON la.id = f.line_account_id
     WHERE f.is_following = 1 AND la.is_active = 1
  )`;

export async function computeDuplicatesStats(options: { forceRefresh?: boolean } = {}): Promise<DuplicatesStats> {
  if (!options.forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.stats;

  const totals = await db.get<{ total_following: number; duplicate_groups: number; friend_dups: number }>(
    rawSql(`
      WITH ${IDENT_CTE},
      groups AS (
        SELECT ident_key, COUNT(DISTINCT line_account_id) AS span, COUNT(*) AS row_cnt
          FROM ident GROUP BY ident_key HAVING span > 1
      )
      SELECT (SELECT COUNT(*) FROM ident) AS total_following,
             (SELECT COUNT(*) FROM groups) AS duplicate_groups,
             (SELECT COALESCE(SUM(row_cnt - 1), 0) FROM groups) AS friend_dups`),
  );
  const totalFollowing = Number(totals?.total_following ?? 0);
  const duplicateGroups = Number(totals?.duplicate_groups ?? 0);
  const friendDups = Number(totals?.friend_dups ?? 0);

  const perAccountRows = await db.all<{ account_id: string; account_name: string; friends: number; dups: number }>(
    rawSql(`
      WITH ${IDENT_CTE},
      spans AS (SELECT ident_key, COUNT(DISTINCT line_account_id) AS span FROM ident GROUP BY ident_key)
      SELECT la.id AS account_id, la.name AS account_name,
             COUNT(i.id) AS friends,
             COALESCE(SUM(CASE WHEN s.span > 1 THEN 1 ELSE 0 END), 0) AS dups
        FROM line_accounts la
        LEFT JOIN ident i ON i.line_account_id = la.id
        LEFT JOIN spans s ON s.ident_key = i.ident_key
       WHERE la.is_active = 1
       GROUP BY la.id, la.name
       ORDER BY (1.0 * COALESCE(SUM(CASE WHEN s.span > 1 THEN 1 ELSE 0 END), 0) / NULLIF(COUNT(i.id), 0)) DESC,
                la.name ASC`),
  );

  // 重なりの表は SQL の自己結合だと D1 の CPU の上限に当たる。組を取って JS で数える
  const pairs = await db.all<{ ident_key: string; line_account_id: string }>(
    rawSql(`
      WITH ${IDENT_CTE},
      dup_keys AS (SELECT ident_key FROM ident GROUP BY ident_key HAVING COUNT(DISTINCT line_account_id) > 1)
      SELECT i.ident_key, i.line_account_id FROM ident i JOIN dup_keys dk ON dk.ident_key = i.ident_key`),
  );
  const accountsByKey = new Map<string, Set<string>>();
  for (const p of pairs) {
    const set = accountsByKey.get(p.ident_key) ?? new Set<string>();
    set.add(p.line_account_id);
    accountsByKey.set(p.ident_key, set);
  }
  const overlap = new Map<string, Map<string, number>>();
  for (const set of accountsByKey.values()) {
    for (const from of set) {
      const row = overlap.get(from) ?? new Map<string, number>();
      overlap.set(from, row);
      for (const to of set) if (to !== from) row.set(to, (row.get(to) ?? 0) + 1);
    }
  }

  const stats: DuplicatesStats = {
    totalFollowing,
    uniquePeople: totalFollowing - friendDups,
    friendDups,
    duplicateGroups,
    wastedPerBroadcastYen: friendDups * MSG_UNIT_YEN,
    msgUnitYen: MSG_UNIT_YEN,
    perAccount: perAccountRows.map((r) => {
      const friends = Number(r.friends);
      const dups = Number(r.dups);
      return { accountId: r.account_id, accountName: r.account_name, friends, dups, dupRate: friends > 0 ? dups / friends : 0 };
    }),
    pairwiseOverlap: [...overlap].flatMap(([fromAccountId, row]) =>
      [...row].map(([toAccountId, count]) => ({ fromAccountId, toAccountId, overlap: count })),
    ),
    computedAt: new Date().toISOString(),
  };
  cached = totalFollowing > 0 ? { stats, at: Date.now() } : null;
  return stats;
}
