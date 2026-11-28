// friends.metadata（JSON の文字列）の読み書き。
import { friends } from '@schema';
import { and, db, desc, eq, isNotNull, ne } from 'void/db';
import { jstNow } from '../time';
import { getFriendById, parseMetadata, type FriendRow } from './friends';

export interface MergeMetadataOptions {
  /**
   * true なら値が null の項目を消す（`PUT /api/friends/:id/metadata`）。
   * false なら null も値として残す（オートメーションの `set_metadata`）
   */
  nullDeletes?: boolean;
}

/**
 * metadata に浅くマージして保存する。友だちが居なければ null。
 * `{ ...existing, ...patch }` なので、入れ子は上書きになる。
 */
export async function mergeFriendMetadata(
  friendId: string,
  patch: Record<string, unknown>,
  options: MergeMetadataOptions = {},
): Promise<FriendRow | null> {
  const friend = await getFriendById(friendId);
  if (!friend) return null;
  const merged: Record<string, unknown> = { ...parseMetadata(friend.metadata), ...patch };
  if (options.nullDeletes) {
    for (const [key, value] of Object.entries(patch)) if (value === null) delete merged[key];
  }
  const now = jstNow();
  const metadata = JSON.stringify(merged);
  await db.update(friends).set({ metadata, updatedAt: now }).where(eq(friends.id, friendId));
  return { ...friend, metadata, updatedAt: now };
}

/**
 * 同じ users.id に結ばれた全アカウントの行の metadata をまとめる。
 * 更新の新しい行を優先し、空文字と null は値として扱わない。
 */
export async function getMergedMetadataByUserId(userId: string): Promise<Record<string, unknown>> {
  const rows = await db
    .select({ metadata: friends.metadata })
    .from(friends)
    .where(and(eq(friends.userId, userId), isNotNull(friends.metadata), ne(friends.metadata, '{}')))
    .orderBy(desc(friends.updatedAt));
  const merged: Record<string, unknown> = {};
  for (const row of rows) {
    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(row.metadata) as Record<string, unknown>;
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(meta)) {
      const taken = merged[key] != null && merged[key] !== '';
      if (value != null && value !== '' && !taken) merged[key] = value;
    }
  }
  return merged;
}

/** 変数展開と条件分岐に使う metadata。user_id があれば結ばれた行をまとめ、無ければ自分の行 */
export async function resolveFriendMetadata(
  friend: Pick<FriendRow, 'userId' | 'metadata'>,
): Promise<Record<string, unknown>> {
  if (friend.userId) return getMergedMetadataByUserId(friend.userId);
  return parseMetadata(friend.metadata);
}
