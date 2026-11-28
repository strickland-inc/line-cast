// スコアリングのルール（scoring_rules）と友だちのスコア。
// 加算そのもの（addScore・applyScoring）は friends の領域にある。
import { friendScores, friends, scoringRules } from '@schema';
import { db, desc, eq } from 'void/db';
import { z } from 'zod';
import { addScore, getFriendScore } from '../friends/score';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type ScoringRuleRow = typeof scoringRules.$inferSelect;

const REQUIRED = 'name, eventType, scoreValue are required';

export const createScoringRuleBody = z.object({
  name: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
  eventType: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
  scoreValue: z.number({ error: REQUIRED }).int({ error: 'scoreValue must be an integer' }),
});

export const updateScoringRuleBody = z.object({
  name: z.string().optional(),
  eventType: z.string().optional(),
  scoreValue: z.number().int({ error: 'scoreValue must be an integer' }).optional(),
  isActive: z.boolean().optional(),
});

export const addFriendScoreBody = z.object({
  scoreChange: z.number({ error: 'scoreChange is required' }).int({ error: 'scoreChange must be an integer' }),
  reason: z.string().nullish(),
});

/** 一覧の形（updatedAt を含む） */
export function serializeScoringRule(row: ScoringRuleRow) {
  return {
    id: row.id,
    name: row.name,
    eventType: row.eventType,
    scoreValue: row.scoreValue,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listScoringRules(): Promise<ScoringRuleRow[]> {
  return db.select().from(scoringRules).orderBy(desc(scoringRules.createdAt));
}

export async function getScoringRuleById(id: string): Promise<ScoringRuleRow | null> {
  const [row] = await db.select().from(scoringRules).where(eq(scoringRules.id, id)).limit(1);
  return row ?? null;
}

export async function createScoringRule(input: z.infer<typeof createScoringRuleBody>): Promise<ScoringRuleRow> {
  const now = jstNow();
  const [row] = await db
    .insert(scoringRules)
    .values({ id: crypto.randomUUID(), name: input.name, eventType: input.eventType, scoreValue: input.scoreValue, createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

export async function updateScoringRule(id: string, input: z.infer<typeof updateScoringRuleBody>): Promise<void> {
  const set: Partial<typeof scoringRules.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.eventType !== undefined) set.eventType = input.eventType;
  if (input.scoreValue !== undefined) set.scoreValue = input.scoreValue;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (Object.keys(set).length === 0) return;
  set.updatedAt = jstNow();
  await db.update(scoringRules).set(set).where(eq(scoringRules.id, id));
}

export async function deleteScoringRule(id: string): Promise<void> {
  await db.delete(scoringRules).where(eq(scoringRules.id, id));
}

/** 今のスコアと履歴（新しい順、件数の上限なし）。友だちが居なくても 0 と空の履歴 */
export async function getFriendScoreWithHistory(friendId: string) {
  const [currentScore, history] = await Promise.all([
    getFriendScore(friendId),
    db.select().from(friendScores).where(eq(friendScores.friendId, friendId)).orderBy(desc(friendScores.createdAt)),
  ]);
  return {
    friendId,
    currentScore,
    history: history.map((h) => ({
      id: h.id,
      scoringRuleId: h.scoringRuleId,
      scoreChange: h.scoreChange,
      reason: h.reason,
      createdAt: h.createdAt,
    })),
  };
}

/**
 * 手でスコアを足す。友だちが無ければ 404（外部キーの誤りを 500 にしない）。
 */
export async function addManualScore(friendId: string, input: z.infer<typeof addFriendScoreBody>) {
  const [friend] = await db.select({ id: friends.id }).from(friends).where(eq(friends.id, friendId)).limit(1);
  if (!friend) throw new ApiError(404, 'Friend not found');
  await addScore({ friendId, scoreChange: input.scoreChange, reason: input.reason ?? null });
  return { friendId, currentScore: await getFriendScore(friendId) };
}
