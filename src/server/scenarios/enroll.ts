// シナリオへの登録。
import { friendScenarios, scenarioSteps, scenarios } from '@schema';
import { asc, db, eq } from 'void/db';
import { toJstString } from '../time';
import { getFriendScenarioById, type FriendScenarioRow } from './repo';
import { computeNextDeliveryAt, shiftedToJstString, toShiftedJst } from './schedule';

export interface EnrollOptions {
  /** 登録の時刻。既定は今 */
  now?: Date;
}

/**
 * 登録する。完了していない登録が既にあれば何もせず null（UNIQUE(friend_id, scenario_id) WHERE status != 'completed'）。
 * シナリオが無ければ null。
 * - `current_step_order` は -1 で始める（0 にすると step_order=0 しか無いシナリオが何も送らずに完了する）
 * - `next_delivery_at` は最初のステップの予定時刻
 * - ステップが無いシナリオは `completed` で入れる（active のまま残さない）
 */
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
