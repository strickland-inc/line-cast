// 汎用テンプレート（templates。シナリオ・自動応答・オートメーションから参照）の管理 API。
import { autoReplies, automations, scenarioSteps, scenarios, templates } from '@schema';
import { and, asc, count, db, desc, eq, isNotNull } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type TemplateRow = typeof templates.$inferSelect;
export const TEMPLATE_MESSAGE_TYPES = ['text', 'image', 'flex', 'carousel'] as const;
type TemplateMessageType = (typeof TEMPLATE_MESSAGE_TYPES)[number];

const REQUIRED = 'name, messageType, messageContent are required';
const TYPE_MESSAGE = `messageType must be one of ${TEMPLATE_MESSAGE_TYPES.join(', ')}`;

export const templateBody = z.object(
  {
    name: z.unknown().optional(),
    category: z.unknown().optional(),
    messageType: z.unknown().optional(),
    messageContent: z.unknown().optional(),
  },
  { error: 'Invalid JSON body' },
);
type TemplateBody = z.infer<typeof templateBody>;

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/**
 * messageType の不正値は DB の CHECK に任せず 400 で断る。
 */
function checkType(value: string): TemplateMessageType {
  if (!(TEMPLATE_MESSAGE_TYPES as readonly string[]).includes(value)) throw new ApiError(400, TYPE_MESSAGE);
  return value as TemplateMessageType;
}

/** automations の actions（JSON）から、params.template_id を読む。壊れた行は飛ばす */
function actionTemplateIds(actions: string): string[] {
  try {
    const parsed = JSON.parse(actions) as Array<{ params?: { template_id?: unknown } }>;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((a) => a?.params?.template_id).filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

/** 一覧と使用数（自動応答 + オートメーションのアクション + シナリオのステップ）。新しい順 */
export async function listTemplatesWithUsage(category?: string) {
  const rows = await db
    .select()
    .from(templates)
    .where(category ? eq(templates.category, category) : undefined)
    .orderBy(desc(templates.createdAt));
  const usage = new Map<string, number>();
  const add = (id: string, n: number) => usage.set(id, (usage.get(id) ?? 0) + n);

  const replyCounts = await db
    .select({ id: autoReplies.templateId, n: count() })
    .from(autoReplies)
    .where(isNotNull(autoReplies.templateId))
    .groupBy(autoReplies.templateId);
  for (const r of replyCounts) if (r.id) add(r.id, r.n);
  // D1 の LIKE は「pattern too complex」に当たるので、actions は JS で読む
  for (const r of await db.select({ actions: automations.actions }).from(automations)) {
    for (const id of actionTemplateIds(r.actions)) add(id, 1);
  }
  const stepCounts = await db
    .select({ id: scenarioSteps.templateId, n: count() })
    .from(scenarioSteps)
    .where(isNotNull(scenarioSteps.templateId))
    .groupBy(scenarioSteps.templateId);
  for (const r of stepCounts) if (r.id) add(r.id, r.n);

  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    messageType: t.messageType,
    messageContent: t.messageContent,
    usageCount: usage.get(t.id) ?? 0,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  }));
}

export async function getTemplate(id: string): Promise<TemplateRow | null> {
  const [row] = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  return row ?? null;
}

/** `GET /api/templates/:id` と削除の判定に使う参照（自動応答とオートメーション） */
export async function getTemplateUsage(templateId: string) {
  const replies = await db
    .select({ id: autoReplies.id, keyword: autoReplies.keyword, matchType: autoReplies.matchType, lineAccountId: autoReplies.lineAccountId })
    .from(autoReplies)
    .where(eq(autoReplies.templateId, templateId))
    .orderBy(desc(autoReplies.createdAt));
  const rules = await db
    .select({ id: automations.id, name: automations.name, eventType: automations.eventType, actions: automations.actions })
    .from(automations)
    .orderBy(desc(automations.createdAt));
  return {
    autoReplies: replies,
    automations: rules
      .filter((r) => actionTemplateIds(r.actions).includes(templateId))
      .map((r) => ({ id: r.id, name: r.name, eventType: r.eventType })),
  };
}

export async function getTemplateDetail(id: string) {
  const row = await getTemplate(id);
  if (!row) throw new ApiError(404, 'Template not found');
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    messageType: row.messageType,
    messageContent: row.messageContent,
    usedBy: await getTemplateUsage(id),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** `GET /api/templates/:id/usages`（自動応答とシナリオのステップ。中身は上の usedBy と違う） */
export async function getTemplateUsages(id: string) {
  if (!(await getTemplate(id))) throw new ApiError(404, 'Template not found');
  const replies = await db
    .select({ id: autoReplies.id, keyword: autoReplies.keyword, lineAccountId: autoReplies.lineAccountId })
    .from(autoReplies)
    .where(eq(autoReplies.templateId, id));
  const steps = await db
    .select({
      scenarioId: scenarioSteps.scenarioId,
      scenarioName: scenarios.name,
      stepId: scenarioSteps.id,
      stepOrder: scenarioSteps.stepOrder,
    })
    .from(scenarioSteps)
    .innerJoin(scenarios, eq(scenarios.id, scenarioSteps.scenarioId))
    .where(eq(scenarioSteps.templateId, id))
    .orderBy(asc(scenarios.name), asc(scenarioSteps.stepOrder));
  return { autoReplies: replies.map((r) => ({ ...r, lineAccountId: r.lineAccountId ?? null })), scenarioSteps: steps };
}

export async function createTemplate(body: TemplateBody) {
  const name = str(body.name);
  const messageType = str(body.messageType);
  const messageContent = str(body.messageContent);
  if (!name || !messageType || !messageContent) throw new ApiError(400, REQUIRED);
  const now = jstNow();
  const [row] = await db
    .insert(templates)
    .values({
      id: crypto.randomUUID(),
      name,
      category: str(body.category) ?? 'general',
      messageType: checkType(messageType),
      messageContent,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return { id: row!.id, name: row!.name, category: row!.category, messageType: row!.messageType, createdAt: row!.createdAt };
}

/** 送った項目だけ更新する。更新のあとで存在を見て 404 `Not found` */
export async function updateTemplate(id: string, body: TemplateBody) {
  const set: Partial<typeof templates.$inferInsert> = {};
  const name = str(body.name);
  const category = str(body.category);
  const messageType = str(body.messageType);
  const messageContent = str(body.messageContent);
  if (name !== undefined) set.name = name;
  if (category !== undefined) set.category = category;
  if (messageType !== undefined) set.messageType = checkType(messageType);
  if (messageContent !== undefined) set.messageContent = messageContent;
  if (Object.keys(set).length > 0) {
    await db.update(templates).set({ ...set, updatedAt: jstNow() }).where(eq(templates.id, id));
  }
  const row = await getTemplate(id);
  if (!row) throw new ApiError(404, 'Not found');
  return { id: row.id, name: row.name, category: row.category, messageType: row.messageType, messageContent: row.messageContent };
}

export type DeleteTemplateResult =
  | { deleted: true }
  | { deleted: false; error: string; usedBy: Awaited<ReturnType<typeof getTemplateUsage>> };

/**
 * 削除。オートメーションの actions は FK が無く、消すと空の送信になるので、参照があれば断る。
 * 自動応答は FK の ON DELETE SET NULL と、保存してある本文に任せる。存在しなくても成功。
 */
export async function deleteTemplate(id: string): Promise<DeleteTemplateResult> {
  const usedBy = await getTemplateUsage(id);
  if (usedBy.automations.length > 0) {
    return {
      deleted: false,
      error: `automation rule (${usedBy.automations.length} 件) でこのテンプレートを参照しています。先にそちらの参照を解除してください。`,
      usedBy,
    };
  }
  await db.delete(templates).where(and(eq(templates.id, id)));
  return { deleted: true };
}
