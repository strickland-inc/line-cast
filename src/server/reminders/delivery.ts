// 汎用リマインダの配信。5 分ごとの cron と 6 時間ごとの cron の両方から呼ぶ。
//
// - 送る前に (登録, ステップ) を claim する。claim は friend_reminder_deliveries への INSERT OR IGNORE
//   （UNIQUE(friend_reminder_id, reminder_step_id)）で、書けた側だけが送る。6 時間境界で cron が2本重なっても1回だけ送る。
//   送ってから印を付けると、cron が重なったときに同じ通知が2回届く
// - LINE に `X-Line-Retry-Key`（登録 id とステップ id から作る）を付ける。claim を外して次の回に送り直しても、
//   LINE が受け付け済みなら 409 で受け流す（24 時間のうち）
// - messages_log の line_account_id に送ったアカウントを書く
// - 友だちのアカウントの行が無いときは env のトークン（別の bot）に落とさず、送らない
//
// 失敗のときの claim:
// - LINE が答えた失敗（LineApiError）のうち、送り直せば通りうるもの（429 のレート制限、408、5xx）は claim を外し、次の回に送る
// - LINE の確定した 4xx（ブロック、宛先の不正など）は claim を残す（送り直しても通らない。毎回 LINE を叩かない）
// - 月間上限の 429（LineMonthlyLimitError）は claim を外し、この回の残りを止める。この回の中では再試行しない
//   （シナリオの cron と同じ扱い。今月は通らないので、同じ回で全員に 429 を返させない）
// - 結果の分からない失敗（ネットワークの切断など、LINE の応答が無いもの）は claim を残す（届いたかもしれないので再送しない）
import { friendReminderDeliveries, friendReminders, lineAccounts, reminderSteps } from '@schema';
import { and, count, db, eq, sql } from 'void/db';
import { getFriendById } from '../friends/friends';
import { uuidFromParts } from '../messages/retry-key';
import { jobClientForAccount, type JobContext } from '../jobs/context';
import type { LineClient } from '../line/client';
import { LineApiError, LineMonthlyLimitError } from '../line/errors';
import { sendAndLog } from '../line/send';
import { buildMessage } from '../messages/build';
import { deliveryGapMs } from '../messages/stealth';
import { isPermanentLineDeliveryError } from '../scenarios/prepare';
import { jstNow } from '../time';

export interface ReminderDeliveryResult {
  /** 時刻の来たステップを持つ登録の数 */
  due: number;
  sent: number;
  /** ほかの回が先に claim したステップ */
  skipped: number;
  failed: number;
  completed: number;
}

interface DueRow {
  friend_reminder_id: string;
  friend_id: string;
  reminder_id: string;
  target_date: string;
  step_id: string;
  offset_minutes: number;
  message_type: string;
  message_content: string;
}

interface DueReminder {
  id: string;
  friendId: string;
  reminderId: string;
  steps: Array<{ id: string; messageType: string; messageContent: string }>;
}

/**
 * 有効な登録（有効なリマインダの active の行）の、まだ claim されておらず時刻の来たステップ。
 * 時刻は `target_date + offset_minutes <= 今`。遅れの上限は無い（過去の日で登録すると次の回にまとめて届く）。
 */
export async function getDueReminderDeliveries(now: Date): Promise<DueReminder[]> {
  const rows = await db.all<DueRow>(sql`
    SELECT fr.id AS friend_reminder_id, fr.friend_id, fr.reminder_id, fr.target_date,
           rs.id AS step_id, rs.offset_minutes, rs.message_type, rs.message_content
      FROM friend_reminders fr
      JOIN reminders r ON r.id = fr.reminder_id AND r.is_active = 1
      JOIN reminder_steps rs ON rs.reminder_id = fr.reminder_id
      LEFT JOIN friend_reminder_deliveries d ON d.friend_reminder_id = fr.id AND d.reminder_step_id = rs.id
     WHERE fr.status = 'active' AND d.id IS NULL
     ORDER BY fr.created_at ASC, fr.id ASC, rs.offset_minutes ASC, rs.created_at ASC`);
  const nowMs = now.getTime();
  const byId = new Map<string, DueReminder>();
  for (const row of rows) {
    const at = new Date(row.target_date).getTime() + row.offset_minutes * 60_000;
    if (!(at <= nowMs)) continue;
    let entry = byId.get(row.friend_reminder_id);
    if (!entry) {
      entry = { id: row.friend_reminder_id, friendId: row.friend_id, reminderId: row.reminder_id, steps: [] };
      byId.set(entry.id, entry);
    }
    entry.steps.push({ id: row.step_id, messageType: row.message_type, messageContent: row.message_content });
  }
  return [...byId.values()];
}

/** 送る権利を取る。取れたら true（ほかの回が取っていれば false） */
async function claimStep(friendReminderId: string, stepId: string): Promise<boolean> {
  const result = await db
    .insert(friendReminderDeliveries)
    .values({ id: crypto.randomUUID(), friendReminderId, reminderStepId: stepId })
    .onConflictDoNothing()
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

async function releaseStep(friendReminderId: string, stepId: string): Promise<void> {
  await db
    .delete(friendReminderDeliveries)
    .where(and(eq(friendReminderDeliveries.friendReminderId, friendReminderId), eq(friendReminderDeliveries.reminderStepId, stepId)));
}

/** 登録とステップで決まる `X-Line-Retry-Key`（UUID v5 の形） */
export function reminderStepRetryKey(friendReminderId: string, stepId: string): Promise<string> {
  return uuidFromParts('linecast:reminder-step:', [friendReminderId, stepId]);
}

/** 配信済み（claim 済み）の数がステップの数以上なら completed にする */
export async function completeReminderIfDone(friendReminderId: string, reminderId: string): Promise<boolean> {
  const [total] = await db.select({ n: count() }).from(reminderSteps).where(eq(reminderSteps.reminderId, reminderId));
  const [done] = await db
    .select({ n: count() })
    .from(friendReminderDeliveries)
    .where(eq(friendReminderDeliveries.friendReminderId, friendReminderId));
  if ((done?.n ?? 0) < (total?.n ?? 0)) return false;
  const result = await db
    .update(friendReminders)
    .set({ status: 'completed', updatedAt: jstNow() })
    .where(and(eq(friendReminders.id, friendReminderId), eq(friendReminders.status, 'active')))
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** 送り直せば通りうる LINE の失敗。claim を外して次の回に任せる */
function isRetryableLineError(error: unknown): boolean {
  return error instanceof LineApiError && !isPermanentLineDeliveryError(error);
}

/**
 * 時刻の来たリマインダを送る。
 * 1件ごとに 50〜250ms 空ける。友だちが居ないか追従していなければ、印を付けずに次へ（毎回評価し直す）。
 */
export async function processReminderDeliveries(ctx: JobContext): Promise<ReminderDeliveryResult> {
  const result: ReminderDeliveryResult = { due: 0, sent: 0, skipped: 0, failed: 0, completed: 0 };
  const due = await getDueReminderDeliveries(ctx.now);
  result.due = due.length;

  for (let i = 0; i < due.length; i++) {
    const fr = due[i]!;
    if (i > 0) await ctx.sleep(deliveryGapMs());
    try {
      const friend = await getFriendById(fr.friendId);
      if (!friend || !friend.isFollowing) continue;

      let client: LineClient = ctx.defaultLineClient;
      if (friend.lineAccountId) {
        const [account] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, friend.lineAccountId)).limit(1);
        if (!account) {
          ctx.logger.warn(`[reminder] skipped friend_reminder=${fr.id}: missing LINE account=${friend.lineAccountId}`);
          continue;
        }
        client = jobClientForAccount(ctx, account);
      }

      for (const step of fr.steps) {
        if (!(await claimStep(fr.id, step.id))) {
          result.skipped++;
          continue;
        }
        try {
          await sendAndLog(
            client,
            {
              type: 'push',
              to: { friendId: friend.id, lineUserId: friend.lineUserId },
              messages: [buildMessage(step.messageType, step.messageContent)],
              retryKey: await reminderStepRetryKey(fr.id, step.id),
            },
            { source: 'reminder', lineAccountId: friend.lineAccountId },
          );
          result.sent++;
        } catch (error) {
          result.failed++;
          if (error instanceof LineMonthlyLimitError) {
            await releaseStep(fr.id, step.id);
            ctx.logger.warn(`[reminder] stopped this tick: ${error.reason} (friend_reminder=${fr.id})`);
            return result;
          }
          if (isRetryableLineError(error)) await releaseStep(fr.id, step.id);
          ctx.logger.error(`[reminder] send failed friend_reminder=${fr.id} step=${step.id}`, error);
          // 同じ友だちの後のステップは順を崩さないよう、この回は送らない
          break;
        }
      }

      if (await completeReminderIfDone(fr.id, fr.reminderId)) result.completed++;
    } catch (error) {
      result.failed++;
      ctx.logger.error(`[reminder] friend_reminder ${fr.id} failed`, error);
    }
  }
  return result;
}
