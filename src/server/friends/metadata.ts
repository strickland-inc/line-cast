import { friends } from '@schema';
import { and, db, desc, eq, isNotNull, ne } from 'void/db';
import { jstNow } from '../time';
import { getFriendById, parseMetadata, type FriendRow } from './friends';

export interface MergeMetadataOptions {
  nullDeletes?: boolean;
}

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

export async function resolveFriendMetadata(
  friend: Pick<FriendRow, 'userId' | 'metadata'>,
): Promise<Record<string, unknown>> {
  if (friend.userId) return getMergedMetadataByUserId(friend.userId);
  return parseMetadata(friend.metadata);
}
