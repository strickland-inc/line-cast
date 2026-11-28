// タグと friend_tags の読み書き。
// 副作用（シナリオ登録、tag_change）を伴う付与は attach.ts。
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

/** 友だちのタグ（名前の順） */
export async function getFriendTags(friendId: string): Promise<TagRow[]> {
  const rows = await db
    .select({ tag: tags })
    .from(tags)
    .innerJoin(friendTags, eq(friendTags.tagId, tags.id))
    .where(eq(friendTags.friendId, friendId))
    .orderBy(asc(tags.name));
  return rows.map((r) => r.tag);
}

/** 一覧の1ページ分の友だちのタグをまとめて引く（D1 の bind の上限 100 に合わせて分ける） */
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

/** タグの付いた友だち（新しい順）。アカウントを渡すとそのアカウントの行だけ */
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

/** マイル `tag_added` を積む。失敗しても付与は止めない */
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

/** friend_tags に1行を入れる。新しく付いたら true。付いていれば何もせず false */
export async function insertFriendTag(friendId: string, tagId: string, assignedAt: string = jstNow()): Promise<boolean> {
  const result = await db.insert(friendTags).values({ friendId, tagId, assignedAt }).onConflictDoNothing().run();
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * タグを付け、新しく付いたときだけマイル `tag_added` を積む。
 * シナリオ登録と tag_change は起こさない。シナリオの到達タグ（on_reach_tag_id）はこれを使う。
 */
export async function addTagToFriend(friendId: string, tagId: string): Promise<boolean> {
  const assignedAt = jstNow();
  const added = await insertFriendTag(friendId, tagId, assignedAt);
  if (added) await enqueueTagMileage(friendId, tagId, assignedAt);
  return added;
}

/** タグを外す。tag_change は起こさない（起こす側は detachTagFromStaff） */
export async function removeTagFromFriend(friendId: string, tagId: string): Promise<void> {
  await db.delete(friendTags).where(and(eq(friendTags.friendId, friendId), eq(friendTags.tagId, tagId)));
}

/** 友だちの詳細の応答に入れる形 */
export function serializeTag(row: TagRow) {
  return { id: row.id, name: row.name, color: row.color, createdAt: row.createdAt };
}
