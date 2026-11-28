// 友だちの読み書き。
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

/**
 * アカウントの行を優先して引き、無ければ line_user_id だけで引く
 * （通知の送信元をずらさないため）。
 */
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
  /** true なら is_following=1 だけ */
  followingOnly?: boolean;
}

/** アカウントの友だち（新しい順） */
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
  /**
   * webhook の署名が一致したアカウント。あれば follow のたびに `line_account_id` を上書きする
   * （同じプロバイダーの2アカウントで取り合う原因でもある）
   */
  lineAccountId?: string | null;
}

export interface FollowResult {
  friend: FriendRow;
  /** 行を新しく作った */
  created: boolean;
}

/**
 * follow を受けたときの作成か更新。
 * - 既存の行: 表示名・画像・ひとことを上書き、`first_followed_at` が空なら `created_at`、
 *   `is_following=0` だった行（または `current_follow_started_at` が空）だけ追従開始を今にする
 * - 新しい行: `first_followed_at`・`current_follow_started_at`・`last_followed_at` を今で入れる
 * - `lineAccountId` があれば `line_account_id` を上書き
 */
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

/**
 * 追従の状態だけを変える。
 * - false（unfollow）: `is_following=0`、`current_follow_started_at=NULL`、追従中だった行だけ
 *   `last_unfollowed_at` を今にして `unfollow_count+1`
 * - true: 追従していなかった行だけ追従開始と `last_followed_at` を今にする
 * 行が無ければ何もしない。シナリオは止めない（配信のときに completed にする）。
 */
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

/** unfollow を受けたとき */
export async function recordUnfollow(lineUserId: string): Promise<void> {
  await updateFriendFollowStatus(lineUserId, false);
}

export interface WebhookUserInput {
  lineUserId: string;
  /** webhook の署名が一致したアカウント */
  lineAccountId: string | null;
  /** 行が無いときだけ呼ぶ。失敗したら null を返す（行は LINE の userId だけで作る） */
  fetchProfile: () => Promise<{ displayName?: string; pictureUrl?: string; statusMessage?: string } | null>;
}

/**
 * message・postback を受けたときに友だちの行を用意する。
 * 行が無ければプロフィールを取って作る。アカウントが分かり行の値と違えば
 * `line_account_id` と `is_following=1` を上書きする。
 */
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

/** `first_tracked_link_id` が空のときだけ入れる（入った値は書き換えない） */
export async function setFriendFirstTrackedLinkIfNull(friendId: string, trackedLinkId: string): Promise<void> {
  await db.run(sql`
    UPDATE friends SET first_tracked_link_id = ${trackedLinkId}, updated_at = ${jstNow()}
     WHERE id = ${friendId} AND first_tracked_link_id IS NULL`);
}

/** API の応答の形（line-harness-oss と同じ。既存のクライアントが読む） */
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

/** `friends.metadata` の文字列を読む。空・不正・オブジェクト以外は `{}` */
export function parseMetadata(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
