import { friendTags, friends, tags } from '@schema';
import { and, asc, db, desc, eq, inArray } from 'void/db';
import { enqueueEngagementEvent } from '../mileage/events';
import { jstNow } from '../time';
import type { FriendRow } from '../friends/friends';

export type TagRow = typeof tags.$inferSelect;

export async function getTagById(id: string): Promise<TagRow | null> {
  const [row] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);
  return row ?? null;
}

export async function getFriendTags(friendId: string): Promise<TagRow[]> {
  const rows = await db
    .select({ tag: tags })
    .from(tags)
    .innerJoin(friendTags, eq(friendTags.tagId, tags.id))
    .where(eq(friendTags.friendId, friendId))
    .orderBy(asc(tags.name));
  return rows.map((r) => r.tag);
}

export async function getFriendTagsByIds(friendIds: readonly string[]): Promise<Map<string, TagRow[]>> {
  const ids = [...new Set(friendIds)];
  const byFriend = new Map<string, TagRow[]>(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const rows = await db
      .select({ friendId: friendTags.friendId, tag: tags })
      .from(friendTags)
      .innerJoin(tags, eq(tags.id, friendTags.tagId))
      .where(inArray(friendTags.friendId, chunk))
      .orderBy(asc(tags.name));
    for (const row of rows) byFriend.get(row.friendId)?.push(row.tag);
  }
  return byFriend;
}

export async function getFriendsByTag(tagId: string, lineAccountId?: string | null): Promise<FriendRow[]> {
  const where = lineAccountId
    ? and(eq(friendTags.tagId, tagId), eq(friends.lineAccountId, lineAccountId))
    : eq(friendTags.tagId, tagId);
  const rows = await db
    .select({ friend: friends })
    .from(friends)
    .innerJoin(friendTags, eq(friendTags.friendId, friends.id))
    .where(where)
    .orderBy(desc(friends.createdAt));
  return rows.map((r) => r.friend);
}

export async function enqueueTagMileage(friendId: string, tagId: string, assignedAt: string): Promise<void> {
  try {
    await enqueueEngagementEvent({
      eventType: 'tag_added',
      source: 'tag',
      sourceEventId: `${friendId}:${tagId}:${assignedAt}`,
      friendId,
      subjectKey: tagId,
      metadata: { tagId },
      occurredAt: assignedAt,
    });
  } catch (error) {
    console.error('tag mileage enqueue failed:', error);
  }
}

export async function insertFriendTag(friendId: string, tagId: string, assignedAt: string = jstNow()): Promise<boolean> {
  const result = await db.insert(friendTags).values({ friendId, tagId, assignedAt }).onConflictDoNothing().run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function addTagToFriend(friendId: string, tagId: string): Promise<boolean> {
  const assignedAt = jstNow();
  const added = await insertFriendTag(friendId, tagId, assignedAt);
  if (added) await enqueueTagMileage(friendId, tagId, assignedAt);
  return added;
}

export async function removeTagFromFriend(friendId: string, tagId: string): Promise<void> {
  await db.delete(friendTags).where(and(eq(friendTags.friendId, friendId), eq(friendTags.tagId, tagId)));
}

export function serializeTag(row: TagRow) {
  return { id: row.id, name: row.name, color: row.color, createdAt: row.createdAt };
}
