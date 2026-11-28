// 緊急停止。誤配信や BAN の兆候があるときに、自動で送る仕組みをまとめて止める。
// 実行すると次のとおり止める。
// - 予約済みの一斉配信を下書きに戻し（scheduled_at を NULL）、シナリオ、オートメーション、自動返信、リマインダーを無効にする
// - 種類ごとに止めた数と失敗を返し、1つでも失敗したら ok=false にする
// - owner と admin だけが実行できる
// 送信中（sending）の一斉配信には触らない（途中で状態を変えると二重送信や取りこぼしになる）。
// 管理画面の action から呼ぶ（/api のルートは作らない）。
import { autoReplies, automations, broadcasts, reminders, scenarios } from '@schema';
import { and, db, eq } from 'void/db';
import type { AuthenticatedStaff } from '../auth/types';
import { ApiError } from '../http';
import { jstNow } from '../time';

export const EMERGENCY_CATEGORIES = ['broadcasts', 'scenarios', 'automations', 'autoReplies', 'reminders'] as const;
export type EmergencyCategory = (typeof EMERGENCY_CATEGORIES)[number];

export interface EmergencyCategoryResult {
  /** 止めた件数 */
  stopped: number;
  /** 止められなかった件数 */
  failed: number;
  /** 失敗の文。止められなかった行の id を含む */
  errors: string[];
}

export interface EmergencyStopResult {
  /** すべての種類が失敗なく止まったか */
  ok: boolean;
  /** 実行した時刻（JST） */
  stoppedAt: string;
  /** 対象のアカウント。null なら全アカウント */
  lineAccountId: string | null;
  results: Record<EmergencyCategory, EmergencyCategoryResult>;
}

export interface EmergencyStopOptions {
  /** 実行するスタッフ。owner か admin でなければ 403 */
  staff: AuthenticatedStaff;
  /** 指定するとそのアカウントの行だけ。省略すると全アカウント */
  lineAccountId?: string | null;
  /** 止める種類。省略すると全部 */
  categories?: readonly EmergencyCategory[];
}

type Target = {
  /** 対象の id を選ぶ */
  select: (lineAccountId: string | null) => Promise<string[]>;
  /** 1 件を止める。止めたら true（そのあいだに状態が変わっていたら false） */
  stop: (id: string, now: string) => Promise<boolean>;
};

function changed(result: unknown): boolean {
  const meta = (result as { meta?: { changes?: number } } | undefined)?.meta;
  return (meta?.changes ?? 0) > 0;
}

const TARGETS: Record<EmergencyCategory, Target> = {
  broadcasts: {
    select: async (accountId) =>
      (
        await db
          .select({ id: broadcasts.id })
          .from(broadcasts)
          .where(and(eq(broadcasts.status, 'scheduled'), accountId ? eq(broadcasts.lineAccountId, accountId) : undefined))
      ).map((r) => r.id),
    // cron の claim（scheduled → sending）と取り合うので、まだ scheduled のときだけ戻す
    stop: async (id) =>
      changed(
        await db
          .update(broadcasts)
          .set({ status: 'draft', scheduledAt: null })
          .where(and(eq(broadcasts.id, id), eq(broadcasts.status, 'scheduled'))),
      ),
  },
  scenarios: {
    select: async (accountId) =>
      (
        await db
          .select({ id: scenarios.id })
          .from(scenarios)
          .where(and(eq(scenarios.isActive, 1), accountId ? eq(scenarios.lineAccountId, accountId) : undefined))
      ).map((r) => r.id),
    stop: async (id, now) =>
      changed(await db.update(scenarios).set({ isActive: 0, updatedAt: now }).where(and(eq(scenarios.id, id), eq(scenarios.isActive, 1)))),
  },
  automations: {
    select: async (accountId) =>
      (
        await db
          .select({ id: automations.id })
          .from(automations)
          .where(and(eq(automations.isActive, 1), accountId ? eq(automations.lineAccountId, accountId) : undefined))
      ).map((r) => r.id),
    stop: async (id, now) =>
      changed(
        await db.update(automations).set({ isActive: 0, updatedAt: now }).where(and(eq(automations.id, id), eq(automations.isActive, 1))),
      ),
  },
  autoReplies: {
    select: async (accountId) =>
      (
        await db
          .select({ id: autoReplies.id })
          .from(autoReplies)
          .where(and(eq(autoReplies.isActive, 1), accountId ? eq(autoReplies.lineAccountId, accountId) : undefined))
      ).map((r) => r.id),
    // auto_replies には updated_at の列が無い
    stop: async (id) =>
      changed(await db.update(autoReplies).set({ isActive: 0 }).where(and(eq(autoReplies.id, id), eq(autoReplies.isActive, 1)))),
  },
  reminders: {
    select: async (accountId) =>
      (
        await db
          .select({ id: reminders.id })
          .from(reminders)
          .where(and(eq(reminders.isActive, 1), accountId ? eq(reminders.lineAccountId, accountId) : undefined))
      ).map((r) => r.id),
    stop: async (id, now) =>
      changed(await db.update(reminders).set({ isActive: 0, updatedAt: now }).where(and(eq(reminders.id, id), eq(reminders.isActive, 1)))),
  },
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 1 つの種類を止める。行ごとに更新して、どの行が止まらなかったかを返す */
async function stopCategory(target: Target, lineAccountId: string | null, now: string): Promise<EmergencyCategoryResult> {
  const result: EmergencyCategoryResult = { stopped: 0, failed: 0, errors: [] };
  let ids: string[];
  try {
    ids = await target.select(lineAccountId);
  } catch (error) {
    // 対象が読めないときは、何も止められていないので失敗にする
    return { stopped: 0, failed: 1, errors: [`対象を読めませんでした: ${message(error)}`] };
  }
  for (const id of ids) {
    try {
      // 選んだあとに別の処理が状態を変えた（送信が始まった、手で止めた）行は数えない
      if (await target.stop(id, now)) result.stopped += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push(`${id}: ${message(error)}`);
    }
  }
  return result;
}

export async function emergencyStop(options: EmergencyStopOptions): Promise<EmergencyStopResult> {
  if (options.staff.role !== 'owner' && options.staff.role !== 'admin') {
    throw new ApiError(403, 'この操作にはowner権限が必要です');
  }
  const lineAccountId = options.lineAccountId ?? null;
  const categories = new Set(options.categories ?? EMERGENCY_CATEGORIES);
  const now = jstNow();

  const results = {} as Record<EmergencyCategory, EmergencyCategoryResult>;
  for (const category of EMERGENCY_CATEGORIES) {
    results[category] = categories.has(category)
      ? await stopCategory(TARGETS[category], lineAccountId, now)
      : { stopped: 0, failed: 0, errors: [] };
  }
  const ok = EMERGENCY_CATEGORIES.every((category) => results[category].failed === 0);
  if (!ok) console.error('[emergency] stop finished with failures', JSON.stringify(results));
  return { ok, stoppedAt: now, lineAccountId, results };
}
