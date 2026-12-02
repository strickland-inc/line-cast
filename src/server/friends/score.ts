import { friendScores, friends, scoringRules } from '@schema';
import { and, db, eq, sql } from 'void/db';
import { setScoreReader } from '../events/bus';
import { jstNow } from '../time';

export interface AddScoreInput {
  friendId: string;
  scoringRuleId?: string | null;
  scoreChange: number;
  reason?: string | null;
}

export async function addScore(input: AddScoreInput): Promise<void> {
  const now = jstNow();
  await db.batch([
    db.insert(friendScores).values({
      id: crypto.randomUUID(),
      friendId: input.friendId,
      scoringRuleId: input.scoringRuleId ?? null,
      scoreChange: input.scoreChange,
      reason: input.reason ?? null,
      createdAt: now,
    }),
    db
      .update(friends)
      .set({ score: sql`${friends.score} + ${input.scoreChange}`, updatedAt: now })
      .where(eq(friends.id, input.friendId)),
  ]);
}

export async function getFriendScore(friendId: string): Promise<number> {
  const [row] = await db.select({ score: friends.score }).from(friends).where(eq(friends.id, friendId)).limit(1);
  return row?.score ?? 0;
}

export async function applyScoring(friendId: string, eventType: string): Promise<number> {
  const rules = await db
    .select()
    .from(scoringRules)
    .where(and(eq(scoringRules.eventType, eventType), eq(scoringRules.isActive, 1)));
  let total = 0;
  for (const rule of rules) {
    await addScore({
      friendId,
      scoringRuleId: rule.id,
      scoreChange: rule.scoreValue,
      reason: `${eventType} → ${rule.name}`,
    });
    total += rule.scoreValue;
  }
  return total;
}

setScoreReader(getFriendScore);
