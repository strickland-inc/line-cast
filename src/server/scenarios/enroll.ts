import { friendScenarios, scenarioSteps, scenarios } from '@schema';
import { asc, db, eq } from 'void/db';
import { toJstString } from '../time';
import { getFriendScenarioById, type FriendScenarioRow } from './repo';
import { computeNextDeliveryAt, shiftedToJstString, toShiftedJst } from './schedule';

export interface EnrollOptions {
  now?: Date;
}

export async function enrollFriendInScenario(
  friendId: string,
  scenarioId: string,
  options: EnrollOptions = {},
): Promise<FriendScenarioRow | null> {
  const [scenario] = await db.select({ deliveryMode: scenarios.deliveryMode }).from(scenarios).where(eq(scenarios.id, scenarioId)).limit(1);
  if (!scenario) return null;

  const [firstStep] = await db
    .select({
      delayMinutes: scenarioSteps.delayMinutes,
      offsetDays: scenarioSteps.offsetDays,
      offsetMinutes: scenarioSteps.offsetMinutes,
      deliveryTime: scenarioSteps.deliveryTime,
    })
    .from(scenarioSteps)
    .where(eq(scenarioSteps.scenarioId, scenarioId))
    .orderBy(asc(scenarioSteps.stepOrder))
    .limit(1);

  const nowDate = options.now ?? new Date();
  const now = toJstString(nowDate);
  const id = crypto.randomUUID();
  let values: typeof friendScenarios.$inferInsert;
  if (!firstStep) {
    values = { id, friendId, scenarioId, currentStepOrder: 0, status: 'completed', startedAt: now, nextDeliveryAt: null, updatedAt: now };
  } else {
    const enrolledAt = toShiftedJst(nowDate);
    const next = computeNextDeliveryAt(scenario.deliveryMode, firstStep, { enrolledAt, previousDeliveredAt: enrolledAt, now: enrolledAt });
    values = {
      id,
      friendId,
      scenarioId,
      currentStepOrder: -1,
      status: 'active',
      startedAt: now,
      nextDeliveryAt: shiftedToJstString(next),
      updatedAt: now,
    };
  }
  const result = await db.insert(friendScenarios).values(values).onConflictDoNothing().run();
  if ((result.meta?.changes ?? 0) === 0) return null;
  return getFriendScenarioById(id);
}
