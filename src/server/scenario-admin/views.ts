// シナリオの読み取りの画面: 配信予定の時刻表、到達率、登録者1人ずつの状態、手での登録。
import { messagesLog, scenarioSteps } from '@schema';
import { and, asc, db, eq, sql } from 'void/db';
import { getFriendById } from '../friends/friends';
import { ApiError } from '../http';
import { resolveStepContent } from '../messages/templates';
import { enrollFriendInScenario } from '../scenarios/enroll';
import { getScenarioSteps, type FriendScenarioRow } from '../scenarios/repo';
import { computeNextDeliveryAt, shiftedToJstString, toShiftedJst } from '../scenarios/schedule';
import { requireScenario } from './crud';

const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;
const epochDay = (d: Date) => Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86_400_000);
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * 配信予定の時刻表（揺らぎなし）。時刻は「JST の時計の値を UTC の欄に入れた Date」で計算し、`+09:00` を付けて返す。
 * Day N は暦の日の差。表示の時:分と曜日は UTC の欄から読む（実行環境の TZ に頼らない）。
 */
export async function previewScenario(scenarioId: string, startAtParam: string | undefined, now: Date = new Date()) {
  const scenario = await requireScenario(scenarioId);
  let base = now;
  if (startAtParam) {
    base = new Date(startAtParam);
    if (Number.isNaN(base.getTime())) throw new ApiError(400, 'startAt must be an ISO 8601 date-time');
  }
  const startAt = toShiftedJst(base);
  const startDay = epochDay(startAt);
  const steps = await getScenarioSteps(scenarioId);
  const resolved = await Promise.all(steps.map((step) => resolveStepContent(step)));

  let prev = startAt;
  const timeline = steps.map((step, i) => {
    const at = computeNextDeliveryAt(scenario.deliveryMode, step, { enrolledAt: startAt, previousDeliveredAt: prev, now: startAt });
    prev = at;
    return {
      stepOrder: step.stepOrder,
      deliveryAt: shiftedToJstString(at),
      deliveryAtLabel: `Day ${epochDay(at) - startDay} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} (${WEEKDAY_JA[at.getUTCDay()]})`,
      messageType: resolved[i]!.messageType,
      messageContent: resolved[i]!.messageContent,
    };
  });
  return { startAt: shiftedToJstString(startAt), steps: timeline };
}

/**
 * 到達率。分母は登録した友だちの数（同じ友だちの再登録は1人）。
 * 「到達」は messages_log にそのステップの outgoing・source='scenario' の行があること。
 */
export async function scenarioStats(scenarioId: string) {
  await requireScenario(scenarioId);
  const counts = await db.get<{ total: number; active_count: number; completed_count: number; paused_count: number }>(sql`
    SELECT COUNT(DISTINCT friend_id) AS total,
           COUNT(DISTINCT CASE WHEN status = 'active' THEN friend_id END) AS active_count,
           COUNT(DISTINCT CASE WHEN status = 'completed' THEN friend_id END) AS completed_count,
           COUNT(DISTINCT CASE WHEN status = 'paused' THEN friend_id END) AS paused_count
      FROM friend_scenarios WHERE scenario_id = ${scenarioId}`);
  const reach = await db
    .select({ stepOrder: scenarioSteps.stepOrder, reachedCount: sql<number>`COUNT(DISTINCT ${messagesLog.friendId})` })
    .from(scenarioSteps)
    .leftJoin(
      messagesLog,
      and(eq(messagesLog.scenarioStepId, scenarioSteps.id), eq(messagesLog.direction, 'outgoing'), eq(messagesLog.source, 'scenario')),
    )
    .where(eq(scenarioSteps.scenarioId, scenarioId))
    .groupBy(scenarioSteps.stepOrder)
    .orderBy(asc(scenarioSteps.stepOrder));
  const enrolledTotal = counts?.total ?? 0;
  return {
    enrolledTotal,
    activeNow: counts?.active_count ?? 0,
    completed: counts?.completed_count ?? 0,
    paused: counts?.paused_count ?? 0,
    steps: reach.map((r) => ({
      stepOrder: r.stepOrder,
      reachedCount: r.reachedCount,
      reachRate: enrolledTotal > 0 ? r.reachedCount / enrolledTotal : 0,
    })),
  };
}

interface EnrollmentRow {
  id: string;
  friend_id: string;
  status: string;
  current_step_order: number;
  started_at: string;
  next_delivery_at: string | null;
  updated_at: string;
  display_name: string | null;
  line_user_id: string;
  next_step_id: string | null;
  next_step_order: number | null;
  next_condition_type: string | null;
  next_condition_value: string | null;
  next_step_on_false: number | null;
  next_delay_minutes: number | null;
}

/**
 * 登録者1人ずつの、今いるステップと次のステップ（新しく更新された順）。
 * 次のステップは cron と同じく「current_step_order より大きい最小の step_order」。
 * note は判定ではなく事実（条件の有無と配信待ち）だけを書く。
 */
export async function listEnrollments(scenarioId: string, statusParam: string | undefined, limitParam: string | undefined) {
  await requireScenario(scenarioId);
  const status = (statusParam ?? '').trim();
  const limit = Math.min(Math.max(Number(limitParam ?? 100) || 100, 1), 500);
  const rows = await db.all<EnrollmentRow>(sql`
    SELECT fs.id, fs.friend_id, fs.status, fs.current_step_order, fs.started_at, fs.next_delivery_at, fs.updated_at,
           f.display_name, f.line_user_id,
           ns.id AS next_step_id, ns.step_order AS next_step_order,
           ns.condition_type AS next_condition_type, ns.condition_value AS next_condition_value,
           ns.next_step_on_false AS next_step_on_false, ns.delay_minutes AS next_delay_minutes
      FROM friend_scenarios fs
      JOIN friends f ON f.id = fs.friend_id
      LEFT JOIN scenario_steps ns
             ON ns.scenario_id = fs.scenario_id
            AND ns.step_order = (SELECT MIN(step_order) FROM scenario_steps
                                  WHERE scenario_id = fs.scenario_id AND step_order > fs.current_step_order)
     WHERE fs.scenario_id = ${scenarioId} AND (${status} = '' OR fs.status = ${status})
     ORDER BY fs.updated_at DESC
     LIMIT ${limit}`);
  return rows.map((r) => {
    const nextOrder = r.next_step_order;
    const note =
      r.status === 'active' && nextOrder !== null
        ? r.next_condition_type
          ? `次のステップ(order=${nextOrder})に条件 ${r.next_condition_type} が設定されています`
          : `次のステップ(order=${nextOrder})の配信待ちです`
        : r.status === 'active'
          ? '次のステップがありません（このtickで完了扱いになります）'
          : null;
    return {
      id: r.id,
      friendId: r.friend_id,
      friendName: r.display_name,
      lineUserId: r.line_user_id,
      status: r.status,
      currentStepOrder: r.current_step_order,
      startedAt: r.started_at,
      nextDeliveryAt: r.next_delivery_at,
      updatedAt: r.updated_at,
      nextStep:
        nextOrder === null
          ? null
          : {
              id: r.next_step_id,
              stepOrder: nextOrder,
              delayMinutes: r.next_delay_minutes,
              conditionType: r.next_condition_type,
              conditionValue: r.next_condition_value,
              nextStepOnFalse: r.next_step_on_false,
            },
      note,
    };
  });
}

/**
 * 手での登録。その場では送らない（配信は cron）。完了していない登録が既にあれば 409。
 * シナリオの is_active とアカウントの一致は確かめない。
 */
export async function enrollManually(scenarioId: string, friendId: string): Promise<FriendScenarioRow> {
  await requireScenario(scenarioId);
  if (!(await getFriendById(friendId))) throw new ApiError(404, 'Friend not found');
  const enrollment = await enrollFriendInScenario(friendId, scenarioId);
  if (!enrollment) throw new ApiError(409, 'Already enrolled in this scenario');
  return enrollment;
}

