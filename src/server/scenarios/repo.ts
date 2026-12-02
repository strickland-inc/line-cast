import { friendScenarios, scenarioSteps, scenarios } from '@schema';
import { and, asc, db, desc, eq, lt, ne, sql } from 'void/db';
import { jstNow, toJstString } from '../time';

export type ScenarioRow = typeof scenarios.$inferSelect;
export type ScenarioStepRow = typeof scenarioSteps.$inferSelect;
export type FriendScenarioRow = typeof friendScenarios.$inferSelect;
export type ScenarioWithSteps = ScenarioRow & { steps: ScenarioStepRow[] };

export async function getScenarioById(id: string): Promise<ScenarioRow | null> {
  const [row] = await db.select().from(scenarios).where(eq(scenarios.id, id)).limit(1);
  return row ?? null;
}

export async function getScenarioSteps(scenarioId: string): Promise<ScenarioStepRow[]> {
  return db.select().from(scenarioSteps).where(eq(scenarioSteps.scenarioId, scenarioId)).orderBy(asc(scenarioSteps.stepOrder));
}

export async function getScenarioWithSteps(id: string): Promise<ScenarioWithSteps | null> {
  const scenario = await getScenarioById(id);
  if (!scenario) return null;
  return { ...scenario, steps: await getScenarioSteps(id) };
}

export async function listScenarios(): Promise<ScenarioRow[]> {
  return db.select().from(scenarios).orderBy(desc(scenarios.createdAt));
}

export function scenarioMatchesAccount(scenario: Pick<ScenarioRow, 'lineAccountId'>, lineAccountId: string | null): boolean {
  return !scenario.lineAccountId || !lineAccountId || scenario.lineAccountId === lineAccountId;
}

export async function listFriendAddScenarios(lineAccountId: string | null): Promise<ScenarioRow[]> {
  const rows = await db
    .select()
    .from(scenarios)
    .where(and(eq(scenarios.triggerType, 'friend_add'), eq(scenarios.isActive, 1)))
    .orderBy(desc(scenarios.createdAt));
  return rows.filter((s) => scenarioMatchesAccount(s, lineAccountId));
}

export async function listTagAddedScenarios(tagId: string): Promise<ScenarioRow[]> {
  return db
    .select()
    .from(scenarios)
    .where(and(eq(scenarios.triggerType, 'tag_added'), eq(scenarios.isActive, 1), eq(scenarios.triggerTagId, tagId)))
    .orderBy(desc(scenarios.createdAt));
}

export async function hasEnrollment(friendId: string, scenarioId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: friendScenarios.id })
    .from(friendScenarios)
    .where(and(eq(friendScenarios.friendId, friendId), eq(friendScenarios.scenarioId, scenarioId)))
    .limit(1);
  return !!row;
}

export async function getFriendScenarioById(id: string): Promise<FriendScenarioRow | null> {
  const [row] = await db.select().from(friendScenarios).where(eq(friendScenarios.id, id)).limit(1);
  return row ?? null;
}

export async function findOpenEnrollment(friendId: string, scenarioId: string): Promise<FriendScenarioRow | null> {
  const [row] = await db
    .select()
    .from(friendScenarios)
    .where(and(eq(friendScenarios.friendId, friendId), eq(friendScenarios.scenarioId, scenarioId), ne(friendScenarios.status, 'completed')))
    .orderBy(desc(friendScenarios.updatedAt))
    .limit(1);
  return row ?? null;
}

export async function claimFriendScenario(id: string, expectedStepOrder: number): Promise<boolean> {
  const result = await db
    .update(friendScenarios)
    .set({ status: 'delivering', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'active'), eq(friendScenarios.currentStepOrder, expectedStepOrder)))
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function releaseFriendScenarioClaim(id: string): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ status: 'active', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'delivering')));
}

export async function advanceFriendScenario(id: string, currentStepOrder: number, nextDeliveryAt: string | null): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ currentStepOrder, nextDeliveryAt, status: 'active', updatedAt: jstNow() })
    .where(eq(friendScenarios.id, id));
}

export async function completeFriendScenario(id: string): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ status: 'completed', nextDeliveryAt: null, updatedAt: jstNow() })
    .where(eq(friendScenarios.id, id));
}

export async function pauseFriendScenario(id: string): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ status: 'paused', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'delivering')));
}

export async function recoverStuckDeliveries(ctx: { now: Date }): Promise<number> {
  const threshold = toJstString(new Date(ctx.now.getTime() - 5 * 60_000));
  const result = await db
    .update(friendScenarios)
    .set({ status: 'active', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.status, 'delivering'), lt(friendScenarios.updatedAt, threshold)))
    .run();
  return result.meta?.changes ?? 0;
}

export async function getDueFriendScenarios(now: Date): Promise<FriendScenarioRow[]> {
  const rows = await db
    .select({ fs: friendScenarios })
    .from(friendScenarios)
    .innerJoin(scenarios, eq(scenarios.id, friendScenarios.scenarioId))
    .where(and(eq(friendScenarios.status, 'active'), eq(scenarios.isActive, 1), sql`${friendScenarios.nextDeliveryAt} IS NOT NULL`));
  const nowMs = now.getTime();
  return rows
    .map((r) => r.fs)
    .filter((fs) => new Date(fs.nextDeliveryAt!).getTime() <= nowMs)
    .sort((a, b) => new Date(a.nextDeliveryAt!).getTime() - new Date(b.nextDeliveryAt!).getTime());
}
