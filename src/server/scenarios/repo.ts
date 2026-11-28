// シナリオと登録（friend_scenarios）の読み書き。状態は active → delivering（claim）→ active・completed・paused。
// claim は cron と即時の step 1 が同じ条件付き UPDATE で取り合う。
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

/** ステップは step_order の順。番号は飛んでいてよい（削除のあと 1, 3, 5 など） */
export async function getScenarioSteps(scenarioId: string): Promise<ScenarioStepRow[]> {
  return db.select().from(scenarioSteps).where(eq(scenarioSteps.scenarioId, scenarioId)).orderBy(asc(scenarioSteps.stepOrder));
}

export async function getScenarioWithSteps(id: string): Promise<ScenarioWithSteps | null> {
  const scenario = await getScenarioById(id);
  if (!scenario) return null;
  return { ...scenario, steps: await getScenarioSteps(id) };
}

/** 全シナリオ（新しい順） */
export async function listScenarios(): Promise<ScenarioRow[]> {
  return db.select().from(scenarios).orderBy(desc(scenarios.createdAt));
}

/** シナリオがそのアカウントで動くか。シナリオかアカウントのどちらかが未指定なら動く */
export function scenarioMatchesAccount(scenario: Pick<ScenarioRow, 'lineAccountId'>, lineAccountId: string | null): boolean {
  return !scenario.lineAccountId || !lineAccountId || scenario.lineAccountId === lineAccountId;
}

/** 友だち追加で登録する、有効な friend_add のシナリオ（新しい順） */
export async function listFriendAddScenarios(lineAccountId: string | null): Promise<ScenarioRow[]> {
  const rows = await db
    .select()
    .from(scenarios)
    .where(and(eq(scenarios.triggerType, 'friend_add'), eq(scenarios.isActive, 1)))
    .orderBy(desc(scenarios.createdAt));
  return rows.filter((s) => scenarioMatchesAccount(s, lineAccountId));
}

/** タグの付与で登録する、有効な tag_added のシナリオ（新しい順） */
export async function listTagAddedScenarios(tagId: string): Promise<ScenarioRow[]> {
  return db
    .select()
    .from(scenarios)
    .where(and(eq(scenarios.triggerType, 'tag_added'), eq(scenarios.isActive, 1), eq(scenarios.triggerTagId, tagId)))
    .orderBy(desc(scenarios.createdAt));
}

/** 状態に関係なく、一度でも登録したことがあるか（completed も含む） */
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

/** 完了していない登録のうち、最後に更新したもの */
export async function findOpenEnrollment(friendId: string, scenarioId: string): Promise<FriendScenarioRow | null> {
  const [row] = await db
    .select()
    .from(friendScenarios)
    .where(and(eq(friendScenarios.friendId, friendId), eq(friendScenarios.scenarioId, scenarioId), ne(friendScenarios.status, 'completed')))
    .orderBy(desc(friendScenarios.updatedAt))
    .limit(1);
  return row ?? null;
}

/**
 * 配信の権利を取る。`status='active'` で `current_step_order` が期待どおりのときだけ `delivering` にする。
 * 取れなければ false（ほかの cron か即時の送信が先に取った）。
 */
export async function claimFriendScenario(id: string, expectedStepOrder: number): Promise<boolean> {
  const result = await db
    .update(friendScenarios)
    .set({ status: 'delivering', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'active'), eq(friendScenarios.currentStepOrder, expectedStepOrder)))
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** 送らずに claim を返す（cron に任せる） */
export async function releaseFriendScenarioClaim(id: string): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ status: 'active', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'delivering')));
}

/** 次のステップへ進める（claim も外れる）。`currentStepOrder` は送った（飛ばした）ステップの番号 */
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

/** claim 中の登録を止める（恒久的な失敗、送り先が無い、アカウントが無い） */
export async function pauseFriendScenario(id: string): Promise<void> {
  await db
    .update(friendScenarios)
    .set({ status: 'paused', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.id, id), eq(friendScenarios.status, 'delivering')));
}

/**
 * `delivering` のまま 5 分を過ぎた登録を `active` に戻す（送信の途中で落ちた分）。戻した件数を返す。
 * 送信のあと進める前に落ちた分は同じステップをもう一度送るが、retry key が同じなので LINE が受け流す。
 */
export async function recoverStuckDeliveries(ctx: { now: Date }): Promise<number> {
  const threshold = toJstString(new Date(ctx.now.getTime() - 5 * 60_000));
  const result = await db
    .update(friendScenarios)
    .set({ status: 'active', updatedAt: jstNow() })
    .where(and(eq(friendScenarios.status, 'delivering'), lt(friendScenarios.updatedAt, threshold)))
    .run();
  return result.meta?.changes ?? 0;
}

/**
 * 配信の時刻が来た登録（古い順）。`Z` と `+09:00` の混ざった行があるので、比べるのは JS の側で行う。
 */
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
