import { friends } from '@schema';
import { and, db, desc, eq, sql } from 'void/db';
import { jstNow } from '../time';

export type FriendRow = typeof friends.$inferSelect;

export async function getFriendById(id: string): Promise<FriendRow | null> {
  const [row] = await db.select().from(friends).where(eq(friends.id, id)).limit(1);
  return row ?? null;
}

export async function getFriendByLineUserId(lineUserId: string): Promise<FriendRow | null> {
  const [row] = await db.select().from(friends).where(eq(friends.lineUserId, lineUserId)).limit(1);
  return row ?? null;
}

export async function getFriendByLineUserIdForAccount(
  lineUserId: string,
  lineAccountId: string | null,
): Promise<FriendRow | null> {
  if (lineAccountId) {
    const [scoped] = await db
      .select()
      .from(friends)
      .where(and(eq(friends.lineUserId, lineUserId), eq(friends.lineAccountId, lineAccountId)))
      .limit(1);
    if (scoped) return scoped;
  }
  return getFriendByLineUserId(lineUserId);
}

export interface ListFriendsByAccountOptions {
  followingOnly?: boolean;
}

export async function listFriendsByAccount(
  lineAccountId: string,
  options: ListFriendsByAccountOptions = {},
): Promise<FriendRow[]> {
  const where = options.followingOnly
    ? and(eq(friends.lineAccountId, lineAccountId), eq(friends.isFollowing, 1))
    : eq(friends.lineAccountId, lineAccountId);
  return db.select().from(friends).where(where).orderBy(desc(friends.createdAt));
}

export interface FollowInput {
  lineUserId: string;
  displayName?: string | null;
  pictureUrl?: string | null;
  statusMessage?: string | null;
  lineAccountId?: string | null;
}

export interface FollowResult {
  friend: FriendRow;
  created: boolean;
}

export async function recordFollow(input: FollowInput): Promise<FollowResult> {
  const now = jstNow();
  const existing = await getFriendByLineUserId(input.lineUserId);
  let created = false;

  if (existing) {
    const displayName = 'displayName' in input ? (input.displayName ?? null) : existing.displayName;
    const pictureUrl = 'pictureUrl' in input ? (input.pictureUrl ?? null) : existing.pictureUrl;
    const statusMessage = 'statusMessage' in input ? (input.statusMessage ?? null) : existing.statusMessage;
    await db.run(sql`
      UPDATE friends
         SET display_name = ${displayName},
             picture_url = ${pictureUrl},
             status_message = ${statusMessage},
             first_followed_at = COALESCE(first_followed_at, created_at),
             current_follow_started_at = CASE
               WHEN is_following = 0 OR current_follow_started_at IS NULL THEN ${now}
               ELSE current_follow_started_at
             END,
             last_followed_at = CASE
               WHEN is_following = 0 THEN ${now}
               ELSE COALESCE(last_followed_at, created_at)
             END,
             is_following = 1,
             updated_at = ${now}
       WHERE line_user_id = ${input.lineUserId}`);
  } else {
    created = true;
    await db.insert(friends).values({
      id: crypto.randomUUID(),
      lineUserId: input.lineUserId,
      displayName: input.displayName ?? null,
      pictureUrl: input.pictureUrl ?? null,
      statusMessage: input.statusMessage ?? null,
      isFollowing: 1,
      firstFollowedAt: now,
      currentFollowStartedAt: now,
      lastFollowedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (input.lineAccountId) {
    await db
      .update(friends)
      .set({ lineAccountId: input.lineAccountId, updatedAt: jstNow() })
      .where(eq(friends.lineUserId, input.lineUserId));
  }

  const friend = await getFriendByLineUserId(input.lineUserId);
  if (!friend) throw new Error('friend row disappeared after follow');
  return { friend, created };
}

export async function updateFriendFollowStatus(lineUserId: string, isFollowing: boolean): Promise<void> {
  const now = jstNow();
  if (isFollowing) {
    await db.run(sql`
      UPDATE friends
         SET first_followed_at = COALESCE(first_followed_at, created_at),
             current_follow_started_at = CASE
               WHEN is_following = 0 OR current_follow_started_at IS NULL THEN ${now}
               ELSE current_follow_started_at
             END,
             last_followed_at = CASE WHEN is_following = 0 THEN ${now} ELSE last_followed_at END,
             is_following = 1,
             updated_at = ${now}
       WHERE line_user_id = ${lineUserId}`);
    return;
  }
  await db.run(sql`
    UPDATE friends
       SET is_following = 0,
           current_follow_started_at = NULL,
           last_unfollowed_at = CASE WHEN is_following = 1 THEN ${now} ELSE last_unfollowed_at END,
           unfollow_count = unfollow_count + CASE WHEN is_following = 1 THEN 1 ELSE 0 END,
           updated_at = ${now}
     WHERE line_user_id = ${lineUserId}`);
}

export async function recordUnfollow(lineUserId: string): Promise<void> {
  await updateFriendFollowStatus(lineUserId, false);
}

export interface WebhookUserInput {
  lineUserId: string;
  lineAccountId: string | null;
  fetchProfile: () => Promise<{ displayName?: string; pictureUrl?: string; statusMessage?: string } | null>;
}

export async function ensureFriendForWebhookUser(input: WebhookUserInput): Promise<FriendRow> {
  let friend = await getFriendByLineUserId(input.lineUserId);
  if (!friend) {
    let profile: Awaited<ReturnType<WebhookUserInput['fetchProfile']>> = null;
    try {
      profile = await input.fetchProfile();
    } catch (error) {
      console.error('[friends] profile lookup failed for unknown user', input.lineUserId, error);
    }
    ({ friend } = await recordFollow({
      lineUserId: input.lineUserId,
      displayName: profile?.displayName ?? null,
      pictureUrl: profile?.pictureUrl ?? null,
      statusMessage: profile?.statusMessage ?? null,
    }));
  }
  if (input.lineAccountId && friend.lineAccountId !== input.lineAccountId) {
    const now = jstNow();
    await db
      .update(friends)
      .set({ lineAccountId: input.lineAccountId, isFollowing: 1, updatedAt: now })
      .where(eq(friends.id, friend.id));
    friend = { ...friend, lineAccountId: input.lineAccountId, isFollowing: 1, updatedAt: now };
  }
  return friend;
}

export async function setFriendFirstTrackedLinkIfNull(friendId: string, trackedLinkId: string): Promise<void> {
  await db.run(sql`
    UPDATE friends SET first_tracked_link_id = ${trackedLinkId}, updated_at = ${jstNow()}
     WHERE id = ${friendId} AND first_tracked_link_id IS NULL`);
}

export function serializeFriend(row: FriendRow) {
  return {
    id: row.id,
    lineUserId: row.lineUserId,
    displayName: row.displayName,
    pictureUrl: row.pictureUrl,
    statusMessage: row.statusMessage,
    isFollowing: Boolean(row.isFollowing),
    metadata: parseMetadata(row.metadata),
    refCode: row.refCode,
    lineAccountId: row.lineAccountId ?? null,
    userId: row.userId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function parseMetadata(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
