// IF-THEN の自動化ルール（automations・automation_logs）の読み書きと応答の形。
//
// - 作成時の line_account_id は、作成の INSERT で一緒に書く
// - ログの limit に上限（500）を付ける（数でない値を SQL に渡さない）
import { automationLogs, automations } from '@schema';
import { and, asc, db, desc, eq, isNull, or } from 'void/db';
import { jstNow } from '../time';

export type AutomationRow = typeof automations.$inferSelect;
export type AutomationLogRow = typeof automationLogs.$inferSelect;

export interface AutomationAction {
  type: string;
  params?: Record<string, unknown>;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 一覧と1件の形 */
export function serializeAutomation(row: AutomationRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    eventType: row.eventType,
    conditions: parseJson<Record<string, unknown>>(row.conditions, {}),
    actions: parseJson<unknown[]>(row.actions, []),
    isActive: Boolean(row.isActive),
    priority: row.priority,
    lineAccountId: row.lineAccountId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeAutomationLog(row: AutomationLogRow) {
  return {
    id: row.id,
    automationId: row.automationId,
    friendId: row.friendId,
    eventData: row.eventData ? parseJson<unknown>(row.eventData, null) : null,
    actionsResult: row.actionsResult ? parseJson<unknown>(row.actionsResult, null) : null,
    status: row.status,
    createdAt: row.createdAt,
  };
}

/**
 * 一覧（`priority DESC, created_at DESC`）。lineAccountId を渡すと、そのアカウントの行と
 * アカウント未指定（全アカウント共通）の行を返す（実行時の一致の判定と同じ）。
 */
export async function listAutomations(lineAccountId?: string | null): Promise<AutomationRow[]> {
  return db
    .select()
    .from(automations)
    .where(lineAccountId ? or(isNull(automations.lineAccountId), eq(automations.lineAccountId, lineAccountId)) : undefined)
    .orderBy(desc(automations.priority), desc(automations.createdAt));
}

export async function getAutomationById(id: string): Promise<AutomationRow | null> {
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  return row ?? null;
}

export interface CreateAutomationInput {
  name: string;
  description?: string | null;
  eventType: string;
  conditions?: Record<string, unknown> | null;
  actions: unknown[];
  priority?: number | null;
  lineAccountId?: string | null;
}

export async function createAutomation(input: CreateAutomationInput): Promise<AutomationRow> {
  const now = jstNow();
  const [row] = await db
    .insert(automations)
    .values({
      id: crypto.randomUUID(),
      name: input.name,
      description: input.description ?? null,
      eventType: input.eventType,
      conditions: JSON.stringify(input.conditions ?? {}),
      actions: JSON.stringify(input.actions),
      priority: input.priority ?? 0,
      lineAccountId: input.lineAccountId || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

export interface UpdateAutomationInput {
  name?: string;
  description?: string | null;
  eventType?: string;
  conditions?: Record<string, unknown>;
  actions?: unknown[];
  isActive?: boolean;
  priority?: number;
}

/** 渡した項目だけを変える。line_account_id は変えない */
export async function updateAutomation(id: string, input: UpdateAutomationInput): Promise<void> {
  const set: Partial<typeof automations.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.description !== undefined) set.description = input.description;
  if (input.eventType !== undefined) set.eventType = input.eventType;
  if (input.conditions !== undefined) set.conditions = JSON.stringify(input.conditions);
  if (input.actions !== undefined) set.actions = JSON.stringify(input.actions);
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (input.priority !== undefined) set.priority = input.priority;
  if (Object.keys(set).length === 0) return;
  set.updatedAt = jstNow();
  await db.update(automations).set(set).where(eq(automations.id, id));
}

export async function deleteAutomation(id: string): Promise<void> {
  await db.delete(automations).where(eq(automations.id, id));
}

export const AUTOMATION_LOG_LIMIT_MAX = 500;

/** 新しい順のログ */
export async function listAutomationLogs(automationId: string, limit: number): Promise<AutomationLogRow[]> {
  return db
    .select()
    .from(automationLogs)
    .where(eq(automationLogs.automationId, automationId))
    .orderBy(desc(automationLogs.createdAt))
    .limit(limit);
}

/** 有効なルールのうち、イベントの種類が同じもの（優先度の高い順、同じなら古い順） */
export async function listActiveAutomationsByEvent(eventType: string): Promise<AutomationRow[]> {
  return db
    .select()
    .from(automations)
    .where(and(eq(automations.eventType, eventType), eq(automations.isActive, 1)))
    .orderBy(desc(automations.priority), asc(automations.createdAt));
}

export async function createAutomationLog(input: {
  automationId: string;
  friendId: string | null;
  eventData: Record<string, unknown>;
  actionsResult: unknown;
  status: 'success' | 'partial' | 'failed';
}): Promise<void> {
  await db.insert(automationLogs).values({
    id: crypto.randomUUID(),
    automationId: input.automationId,
    friendId: input.friendId,
    eventData: JSON.stringify(input.eventData),
    actionsResult: JSON.stringify(input.actionsResult),
    status: input.status,
    createdAt: jstNow(),
  });
}
