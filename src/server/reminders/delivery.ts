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
  due: number;
  sent: number;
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

export function reminderStepRetryKey(friendReminderId: string, stepId: string): Promise<string> {
  return uuidFromParts('linecast:reminder-step:', [friendReminderId, stepId]);
}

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

function isRetryableLineError(error: unknown): boolean {
  return error instanceof LineApiError && !isPermanentLineDeliveryError(error);
}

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
