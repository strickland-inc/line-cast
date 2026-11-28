// 日付基準のリマインダの作成・変更・削除、ステップ、友だちの登録。
//
// - POST /api/reminders は line_account_id を同じ INSERT で書く
// - ステップの追加と登録で、リマインダ・友だちが無ければ 404（外部キーの誤りを 500 にしない）
// - messageType と targetDate の不正は 400（日付が不正だと、配信されないまま残る）
// - ステップの削除は `:reminderId` でも絞る（別のリマインダのステップを消さない）
import { friendReminders, friends, reminderSteps, reminders } from '@schema';
import { and, asc, db, desc, eq } from 'void/db';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type ReminderRow = typeof reminders.$inferSelect;
export type ReminderStepRow = typeof reminderSteps.$inferSelect;
export type FriendReminderRow = typeof friendReminders.$inferSelect;

const STEP_MESSAGE_TYPES = ['text', 'image', 'flex'] as const;

export async function readJsonObject(req: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function serializeReminder(row: ReminderRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeReminderStep(row: ReminderStepRow) {
  return {
    id: row.id,
    reminderId: row.reminderId,
    offsetMinutes: row.offsetMinutes,
    messageType: row.messageType,
    messageContent: row.messageContent,
    createdAt: row.createdAt,
  };
}

/** 新しい順。lineAccountId を渡すと、そのアカウントの行だけ（NULL の行は含めない） */
export async function listReminders(lineAccountId?: string): Promise<ReminderRow[]> {
  return db
    .select()
    .from(reminders)
    .where(lineAccountId ? eq(reminders.lineAccountId, lineAccountId) : undefined)
    .orderBy(desc(reminders.createdAt));
}

export async function getReminder(id: string): Promise<ReminderRow | null> {
  const [row] = await db.select().from(reminders).where(eq(reminders.id, id)).limit(1);
  return row ?? null;
}

/** ステップは offset_minutes の順 */
export async function getReminderSteps(reminderId: string): Promise<ReminderStepRow[]> {
  return db.select().from(reminderSteps).where(eq(reminderSteps.reminderId, reminderId)).orderBy(asc(reminderSteps.offsetMinutes));
}

async function requireReminder(id: string): Promise<ReminderRow> {
  const row = await getReminder(id);
  if (!row) throw new ApiError(404, 'Reminder not found');
  return row;
}

export async function createReminder(body: Record<string, unknown>): Promise<ReminderRow> {
  if (!body.name) throw new ApiError(400, 'name is required');
  if (typeof body.name !== 'string') throw new ApiError(400, 'name must be a string');
  const description = typeof body.description === 'string' ? body.description : null;
  const lineAccountId = typeof body.lineAccountId === 'string' && body.lineAccountId ? body.lineAccountId : null;
  const now = jstNow();
  const [row] = await db
    .insert(reminders)
    .values({ id: crypto.randomUUID(), name: body.name, description, lineAccountId, createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

/** name・description・isActive だけを変える（lineAccountId は変えない）。無ければ null */
export async function updateReminder(id: string, body: Record<string, unknown>): Promise<ReminderRow | null> {
  const patch: Partial<typeof reminders.$inferInsert> = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') throw new ApiError(400, 'name must be a string');
    patch.name = body.name;
  }
  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== 'string') throw new ApiError(400, 'description must be a string');
    patch.description = body.description;
  }
  if (body.isActive !== undefined) patch.isActive = body.isActive ? 1 : 0;
  if (Object.keys(patch).length > 0) {
    patch.updatedAt = jstNow();
    await db.update(reminders).set(patch).where(eq(reminders.id, id));
  }
  return getReminder(id);
}

/** 存在しなくても成功。ステップと登録は ON DELETE CASCADE で消える */
export async function deleteReminder(id: string): Promise<void> {
  await db.delete(reminders).where(eq(reminders.id, id));
}

export async function addReminderStep(reminderId: string, body: Record<string, unknown>): Promise<ReminderStepRow> {
  if (body.offsetMinutes === undefined || !body.messageType || !body.messageContent) {
    throw new ApiError(400, 'offsetMinutes, messageType, messageContent are required');
  }
  if (typeof body.offsetMinutes !== 'number' || !Number.isInteger(body.offsetMinutes)) {
    throw new ApiError(400, 'offsetMinutes must be an integer');
  }
  if (!(STEP_MESSAGE_TYPES as readonly unknown[]).includes(body.messageType)) {
    throw new ApiError(400, 'messageType must be text, image, or flex');
  }
  if (typeof body.messageContent !== 'string') throw new ApiError(400, 'messageContent must be a string');
  await requireReminder(reminderId);
  const [row] = await db
    .insert(reminderSteps)
    .values({
      id: crypto.randomUUID(),
      reminderId,
      offsetMinutes: body.offsetMinutes,
      messageType: body.messageType as ReminderStepRow['messageType'],
      messageContent: body.messageContent,
      createdAt: jstNow(),
    })
    .returning();
  return row!;
}

/** 存在しなくても成功。ほかのリマインダのステップは消さない */
export async function deleteReminderStep(reminderId: string, stepId: string): Promise<void> {
  await db.delete(reminderSteps).where(and(eq(reminderSteps.id, stepId), eq(reminderSteps.reminderId, reminderId)));
}

/**
 * 友だちを基準日つきで登録する。配信は cron（processReminderDeliveries）。重複登録は止めない。
 * targetDate は Date として読める文字列（`2026-12-01` や `2026-12-01T10:00:00+09:00`）。
 */
export async function enrollFriendInReminder(reminderId: string, friendId: string, body: Record<string, unknown>): Promise<FriendReminderRow> {
  if (!body.targetDate) throw new ApiError(400, 'targetDate is required');
  if (typeof body.targetDate !== 'string' || Number.isNaN(new Date(body.targetDate).getTime())) {
    throw new ApiError(400, 'targetDate must be a valid date');
  }
  await requireReminder(reminderId);
  const [friend] = await db.select({ id: friends.id }).from(friends).where(eq(friends.id, friendId)).limit(1);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const now = jstNow();
  const [row] = await db
    .insert(friendReminders)
    .values({ id: crypto.randomUUID(), friendId, reminderId, targetDate: body.targetDate, createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

/** 友だちの登録（基準日の順） */
export async function listFriendReminders(friendId: string): Promise<FriendReminderRow[]> {
  return db.select().from(friendReminders).where(eq(friendReminders.friendId, friendId)).orderBy(asc(friendReminders.targetDate));
}

/** 行は消さず `cancelled` にする。存在しなくても成功 */
export async function cancelFriendReminder(id: string): Promise<void> {
  await db.update(friendReminders).set({ status: 'cancelled', updatedAt: jstNow() }).where(eq(friendReminders.id, id));
}
