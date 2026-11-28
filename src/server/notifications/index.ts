// 通知ルール（notification_rules）と通知（notifications）の管理 API。
// 通知の行を書くのは送信量の警告（src/server/platform/quota-alert.ts）。ここは読むだけ。
import { notificationRules, notifications } from '@schema';
import { and, db, desc, eq } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type NotificationRuleRow = typeof notificationRules.$inferSelect;

/** JSON の列を読む。壊れていれば fallback */
function parseJson<T>(raw: string | null, fallback: T): T {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function base(row: NotificationRuleRow) {
  return {
    id: row.id,
    name: row.name,
    eventType: row.eventType,
    conditions: parseJson<Record<string, unknown>>(row.conditions, {}),
    channels: parseJson<string[]>(row.channels, []),
    isActive: Boolean(row.isActive),
  };
}

/** 新しい順。`lineAccountId` を渡すとそのアカウントの行だけ（未割当の行は含めない） */
export async function listNotificationRules(lineAccountId?: string) {
  const rows = await db
    .select()
    .from(notificationRules)
    .where(lineAccountId ? eq(notificationRules.lineAccountId, lineAccountId) : undefined)
    .orderBy(desc(notificationRules.createdAt));
  return rows.map((r) => ({ ...base(r), createdAt: r.createdAt, updatedAt: r.updatedAt }));
}

async function getRule(id: string): Promise<NotificationRuleRow | null> {
  const [row] = await db.select().from(notificationRules).where(eq(notificationRules.id, id)).limit(1);
  return row ?? null;
}

/** 1件。updatedAt は返さない */
export async function getNotificationRule(id: string) {
  const row = await getRule(id);
  if (!row) throw new ApiError(404, 'Not found');
  return { ...base(row), createdAt: row.createdAt };
}

const objectOrUndefined = z.unknown().optional();

export const ruleBody = z.object(
  {
    name: z.unknown().optional(),
    eventType: z.unknown().optional(),
    conditions: objectOrUndefined,
    channels: objectOrUndefined,
    isActive: z.unknown().optional(),
  },
  { error: 'Invalid JSON body' },
);
type RuleBody = z.infer<typeof ruleBody>;

function conditionsOf(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'conditions must be an object');
  return value as Record<string, unknown>;
}

function channelsOf(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new ApiError(400, 'channels must be an array of strings');
  }
  return value;
}

/** 作成。line_account_id は設定できない */
export async function createNotificationRule(body: RuleBody) {
  if (typeof body.name !== 'string' || !body.name || typeof body.eventType !== 'string' || !body.eventType) {
    throw new ApiError(400, 'name and eventType are required');
  }
  const now = jstNow();
  const [row] = await db
    .insert(notificationRules)
    .values({
      id: crypto.randomUUID(),
      name: body.name,
      eventType: body.eventType,
      conditions: JSON.stringify(conditionsOf(body.conditions) ?? {}),
      channels: JSON.stringify(channelsOf(body.channels) ?? ['dashboard']),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const r = base(row!);
  return { id: r.id, name: r.name, eventType: r.eventType, channels: r.channels, createdAt: row!.createdAt };
}

/** 送った項目だけ更新する。更新のあとで存在を見て 404 */
export async function updateNotificationRule(id: string, body: RuleBody) {
  const set: Partial<typeof notificationRules.$inferInsert> = {};
  if (typeof body.name === 'string') set.name = body.name;
  if (typeof body.eventType === 'string') set.eventType = body.eventType;
  const conditions = conditionsOf(body.conditions);
  if (conditions) set.conditions = JSON.stringify(conditions);
  const channels = channelsOf(body.channels);
  if (channels) set.channels = JSON.stringify(channels);
  if (body.isActive !== undefined) set.isActive = body.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    await db.update(notificationRules).set({ ...set, updatedAt: jstNow() }).where(eq(notificationRules.id, id));
  }
  const row = await getRule(id);
  if (!row) throw new ApiError(404, 'Not found');
  const r = base(row);
  return { id: r.id, name: r.name, eventType: r.eventType, channels: r.channels, isActive: r.isActive };
}

/** 削除。存在しなくても成功 */
export async function deleteNotificationRule(id: string): Promise<void> {
  await db.delete(notificationRules).where(eq(notificationRules.id, id));
}

export interface ListNotificationsInput {
  status?: string;
  limit?: string;
  lineAccountId?: string;
}

/** 新しい順。limit は既定 100、上限なし（数でなければ既定値） */
export async function listNotifications(input: ListNotificationsInput) {
  const parsed = Number(input.limit ?? '100');
  const limit = Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 100;
  const where = and(
    input.lineAccountId ? eq(notifications.lineAccountId, input.lineAccountId) : undefined,
    input.status ? eq(notifications.status, input.status as 'pending' | 'sent' | 'failed') : undefined,
  );
  const rows = await db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt)).limit(limit);
  return rows.map((n) => ({
    id: n.id,
    ruleId: n.ruleId,
    eventType: n.eventType,
    title: n.title,
    body: n.body,
    channel: n.channel,
    status: n.status,
    metadata: n.metadata ? parseJson<unknown>(n.metadata, null) : null,
    createdAt: n.createdAt,
  }));
}
