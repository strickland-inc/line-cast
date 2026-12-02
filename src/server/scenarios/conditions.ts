import { friends } from '@schema';
import { and, db, desc, eq, sql } from 'void/db';
import { getFriendById, type FriendRow } from '../friends/friends';
import { resolveFriendMetadata } from '../friends/metadata';

export const SUPPORTED_CONDITION_TYPES = ['tag_exists', 'tag_not_exists', 'metadata_equals', 'metadata_not_equals'] as const;
export type ConditionType = (typeof SUPPORTED_CONDITION_TYPES)[number];

export function isSupportedConditionType(value: unknown): value is ConditionType {
  return typeof value === 'string' && (SUPPORTED_CONDITION_TYPES as readonly string[]).includes(value);
}

async function hasTagAcrossLinkedRows(friendId: string, tagId: string): Promise<boolean> {
  const row = await db.get<{ found: number }>(sql`
    SELECT 1 AS found FROM friend_tags ft
     INNER JOIN friends tagged_friend ON tagged_friend.id = ft.friend_id
     WHERE ft.tag_id = ${tagId}
       AND (tagged_friend.id = ${friendId}
            OR tagged_friend.user_id = (SELECT user_id FROM friends WHERE id = ${friendId} AND user_id IS NOT NULL))
     LIMIT 1`);
  return !!row;
}

export async function evaluateCondition(
  friendId: string,
  step: { conditionType: string | null; conditionValue: string | null },
): Promise<boolean> {
  if (!step.conditionType) return true;
  if (!isSupportedConditionType(step.conditionType)) {
    console.error(`[scenario] unknown condition_type "${step.conditionType}" for friend=${friendId} — skipping step`);
    return false;
  }
  if (!step.conditionValue) {
    console.error(`[scenario] condition_type=${step.conditionType} has empty condition_value for friend=${friendId} — skipping step`);
    return false;
  }
  switch (step.conditionType) {
    case 'tag_exists':
      return hasTagAcrossLinkedRows(friendId, step.conditionValue);
    case 'tag_not_exists':
      return !(await hasTagAcrossLinkedRows(friendId, step.conditionValue));
    case 'metadata_equals':
    case 'metadata_not_equals': {
      let raw: unknown;
      try {
        raw = JSON.parse(step.conditionValue);
      } catch {
        console.error(`[scenario] malformed condition_value JSON for friend=${friendId} — skipping step`);
        return false;
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof (raw as { key?: unknown }).key !== 'string' || !('value' in raw)) {
        console.error(`[scenario] condition_value missing key/value for friend=${friendId} — skipping step`);
        return false;
      }
      const parsed = raw as { key: string; value: unknown };
      const friend = await getFriendById(friendId);
      const metadata = await resolveFriendMetadata({ userId: friend?.userId ?? null, metadata: friend?.metadata ?? '{}' });
      const actual = metadata[parsed.key];
      return step.conditionType === 'metadata_equals' ? actual === parsed.value : actual !== parsed.value;
    }
  }
}

export async function resolveScenarioDeliveryFriend(enrolled: FriendRow, scenarioAccountId: string | null): Promise<FriendRow | null> {
  if (!scenarioAccountId || enrolled.lineAccountId === scenarioAccountId) return enrolled;
  if (enrolled.userId) {
    const [linked] = await db
      .select()
      .from(friends)
      .where(and(eq(friends.userId, enrolled.userId), eq(friends.lineAccountId, scenarioAccountId)))
      .orderBy(desc(friends.isFollowing), desc(friends.updatedAt))
      .limit(1);
    if (linked) return linked.isFollowing ? linked : null;
  }
  return enrolled.lineAccountId === null ? enrolled : null;
}
