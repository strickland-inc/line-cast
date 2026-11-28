// シナリオとステップの作成・変更・削除。
//
// - POST /api/scenarios は line_account_id と is_active を同じ INSERT で書き、保存した行を返す
//   （UPDATE の前の行を返すと、応答の lineAccountId が null のままになる）
// - ステップの PUT・DELETE は `:id`（scenario_id）でも絞る（別のシナリオのステップを変えさせない）
// - triggerType・messageType の不正と stepOrder の重複は 400・409（D1 の CHECK・UNIQUE の 500 にしない）
import { scenarioSteps, scenarios, tags, templates } from '@schema';
import { and, count, db, desc, eq, isNull, or } from 'void/db';
import { ApiError } from '../http';
import { normalizeStoredMessageType } from '../messages/build';
import { getScenarioById, type ScenarioRow, type ScenarioStepRow } from '../scenarios/repo';
import type { DeliveryMode } from '../scenarios/schedule';
import { jstNow } from '../time';
import {
  DELIVERY_MODES,
  assertStepCondition,
  assertStepMessageType,
  assertStepSchedule,
  assertTriggerType,
  optionalInt,
  optionalString,
  type StepScheduleInput,
} from './validate';

export type ScenarioWithStepCount = ScenarioRow & { stepCount: number };

/**
 * 一覧（新しい順）。lineAccountId を渡すと、そのアカウントの行と全アカウント共通（NULL）の行
 * （webhook と LIFF がどのアカウントでも登録する分）を返す。
 */
export async function listScenariosWithStepCount(lineAccountId?: string): Promise<ScenarioWithStepCount[]> {
  const rows = await db
    .select({ scenario: scenarios, stepCount: count(scenarioSteps.id) })
    .from(scenarios)
    .leftJoin(scenarioSteps, eq(scenarioSteps.scenarioId, scenarios.id))
    .where(lineAccountId ? or(isNull(scenarios.lineAccountId), eq(scenarios.lineAccountId, lineAccountId)) : undefined)
    .groupBy(scenarios.id)
    .orderBy(desc(scenarios.createdAt));
  return rows.map((r) => ({ ...r.scenario, stepCount: r.stepCount }));
}

export async function requireScenario(id: string): Promise<ScenarioRow> {
  const scenario = await getScenarioById(id);
  if (!scenario) throw new ApiError(404, 'Scenario not found');
  return scenario;
}

function isUniqueViolation(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return /UNIQUE constraint failed/i.test(text);
}

export async function createScenarioFromBody(body: Record<string, unknown>): Promise<ScenarioRow> {
  if (!body.name || !body.triggerType) throw new ApiError(400, 'name and triggerType are required');
  if (typeof body.name !== 'string') throw new ApiError(400, 'name must be a string');
  assertTriggerType(body.triggerType);
  const deliveryMode = (body.deliveryMode ?? 'relative') as DeliveryMode;
  if (!DELIVERY_MODES.includes(deliveryMode)) throw new ApiError(400, 'invalid deliveryMode');

  const now = jstNow();
  const [row] = await db
    .insert(scenarios)
    .values({
      id: crypto.randomUUID(),
      name: body.name,
      description: optionalString(body, 'description') ?? null,
      triggerType: body.triggerType,
      triggerTagId: optionalString(body, 'triggerTagId') ?? null,
      isActive: body.isActive === false ? 0 : 1,
      deliveryMode,
      lineAccountId: optionalString(body, 'lineAccountId') || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

/** name・description・triggerType・triggerTagId・isActive だけを変える。deliveryMode と lineAccountId は変えない */
export async function updateScenarioFromBody(id: string, body: Record<string, unknown>): Promise<ScenarioRow> {
  if (body.deliveryMode !== undefined) throw new ApiError(400, 'deliveryMode cannot be changed after creation');
  const patch: Partial<typeof scenarios.$inferInsert> = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') throw new ApiError(400, 'name must be a string');
    patch.name = body.name;
  }
  const description = optionalString(body, 'description');
  if (description !== undefined) patch.description = description;
  if (body.triggerType !== undefined) {
    assertTriggerType(body.triggerType);
    patch.triggerType = body.triggerType;
  }
  const triggerTagId = optionalString(body, 'triggerTagId');
  if (triggerTagId !== undefined) patch.triggerTagId = triggerTagId;
  if (body.isActive !== undefined) patch.isActive = body.isActive ? 1 : 0;

  if (Object.keys(patch).length > 0) {
    patch.updatedAt = jstNow();
    await db.update(scenarios).set(patch).where(eq(scenarios.id, id));
  }
  return requireScenario(id);
}

/** 存在しなくても成功。ステップと登録は ON DELETE CASCADE で消える */
export async function deleteScenario(id: string): Promise<void> {
  await db.delete(scenarios).where(eq(scenarios.id, id));
}

async function assertReferences(templateId: string | null | undefined, onReachTagId: string | null | undefined) {
  let template: { messageType: string; messageContent: string } | null = null;
  if (templateId != null) {
    const [row] = await db
      .select({ messageType: templates.messageType, messageContent: templates.messageContent })
      .from(templates)
      .where(eq(templates.id, templateId))
      .limit(1);
    if (!row) throw new ApiError(400, 'templateId not found');
    template = row;
  }
  if (onReachTagId != null) {
    const [row] = await db.select({ id: tags.id }).from(tags).where(eq(tags.id, onReachTagId)).limit(1);
    if (!row) throw new ApiError(400, 'onReachTagId not found');
  }
  return template;
}

function scheduleOf(body: Record<string, unknown>): StepScheduleInput {
  return {
    delayMinutes: body.delayMinutes,
    offsetDays: body.offsetDays,
    offsetMinutes: body.offsetMinutes,
    deliveryTime: body.deliveryTime,
  };
}

export async function addStepFromBody(scenarioId: string, body: Record<string, unknown>): Promise<ScenarioStepRow> {
  if (body.stepOrder === undefined || !body.messageType || !body.messageContent) {
    throw new ApiError(400, 'stepOrder, messageType, and messageContent are required');
  }
  const stepOrder = optionalInt(body, 'stepOrder')!;
  assertStepMessageType(body.messageType);
  if (typeof body.messageContent !== 'string') throw new ApiError(400, 'messageContent must be a string');

  const scenario = await requireScenario(scenarioId);
  assertStepSchedule(scenario.deliveryMode, scheduleOf(body));
  assertStepCondition(body.conditionType, body.conditionValue);
  const templateId = optionalString(body, 'templateId');
  const onReachTagId = optionalString(body, 'onReachTagId');
  await assertReferences(templateId, onReachTagId);

  try {
    const [row] = await db
      .insert(scenarioSteps)
      .values({
        id: crypto.randomUUID(),
        scenarioId,
        stepOrder,
        delayMinutes: optionalInt(body, 'delayMinutes') ?? 0,
        messageType: body.messageType,
        messageContent: body.messageContent,
        conditionType: optionalString(body, 'conditionType') || null,
        conditionValue: optionalString(body, 'conditionValue') ?? null,
        nextStepOnFalse: optionalInt(body, 'nextStepOnFalse') ?? null,
        offsetDays: optionalInt(body, 'offsetDays') ?? null,
        offsetMinutes: optionalInt(body, 'offsetMinutes') ?? null,
        deliveryTime: optionalString(body, 'deliveryTime') ?? null,
        templateId: templateId ?? null,
        onReachTagId: onReachTagId ?? null,
        createdAt: jstNow(),
      })
      .returning();
    return row!;
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, 'stepOrder already exists in this scenario');
    throw error;
  }
}

async function getStepOfScenario(scenarioId: string, stepId: string): Promise<ScenarioStepRow | null> {
  const [row] = await db
    .select()
    .from(scenarioSteps)
    .where(and(eq(scenarioSteps.id, stepId), eq(scenarioSteps.scenarioId, scenarioId)))
    .limit(1);
  return row ?? null;
}

/**
 * ステップの部分更新。条件と日時は、触った項目だけを既存の値と合わせて検査する。
 * templateId を指定すると、テンプレートの型（carousel は flex）と本文で本文を上書きする。
 */
export async function updateStepFromBody(scenarioId: string, stepId: string, body: Record<string, unknown>): Promise<ScenarioStepRow> {
  if (body.conditionType !== undefined || body.conditionValue !== undefined) {
    const existing = await getStepOfScenario(scenarioId, stepId);
    if (!existing) throw new ApiError(404, 'Step not found');
    const type = body.conditionType !== undefined ? body.conditionType : existing.conditionType;
    const value = body.conditionValue !== undefined ? body.conditionValue : existing.conditionValue;
    assertStepCondition(type, value);
  }

  const templateId = optionalString(body, 'templateId');
  const onReachTagId = optionalString(body, 'onReachTagId');
  const template = await assertReferences(templateId, onReachTagId);

  const scheduleTouched = body.delayMinutes != null || body.offsetDays != null || body.offsetMinutes != null || body.deliveryTime != null;
  if (scheduleTouched) {
    const scenario = await requireScenario(scenarioId);
    const existing = await getStepOfScenario(scenarioId, stepId);
    if (!existing) throw new ApiError(404, 'Step not found');
    // 違う方式の項目は送られた値で弾き、同じ方式の片方だけの更新は既存の値で埋める
    const merged = scheduleOf(body);
    if (scenario.deliveryMode === 'relative') {
      merged.delayMinutes ??= existing.delayMinutes;
    } else if (scenario.deliveryMode === 'elapsed') {
      if (merged.offsetDays === undefined && existing.offsetDays != null) merged.offsetDays = existing.offsetDays;
      if (merged.offsetMinutes === undefined && existing.offsetMinutes != null) merged.offsetMinutes = existing.offsetMinutes;
    } else {
      if (merged.offsetDays === undefined && existing.offsetDays != null) merged.offsetDays = existing.offsetDays;
      if (merged.deliveryTime === undefined && existing.deliveryTime != null) merged.deliveryTime = existing.deliveryTime;
    }
    assertStepSchedule(scenario.deliveryMode, merged);
  }

  const patch: Partial<typeof scenarioSteps.$inferInsert> = {};
  const stepOrder = optionalInt(body, 'stepOrder');
  if (stepOrder != null) patch.stepOrder = stepOrder;
  const delayMinutes = optionalInt(body, 'delayMinutes');
  if (delayMinutes != null) patch.delayMinutes = delayMinutes;
  if (template) {
    patch.messageType = normalizeStoredMessageType(template.messageType) as ScenarioStepRow['messageType'];
    patch.messageContent = template.messageContent;
  } else {
    if (body.messageType !== undefined) {
      assertStepMessageType(body.messageType);
      patch.messageType = body.messageType;
    }
    const content = optionalString(body, 'messageContent');
    if (content != null) patch.messageContent = content;
  }
  const conditionType = optionalString(body, 'conditionType');
  if (conditionType !== undefined) patch.conditionType = conditionType || null;
  const conditionValue = optionalString(body, 'conditionValue');
  if (conditionValue !== undefined) patch.conditionValue = conditionValue;
  const nextStepOnFalse = optionalInt(body, 'nextStepOnFalse');
  if (nextStepOnFalse !== undefined) patch.nextStepOnFalse = nextStepOnFalse;
  const offsetDays = optionalInt(body, 'offsetDays');
  if (offsetDays !== undefined) patch.offsetDays = offsetDays;
  const offsetMinutes = optionalInt(body, 'offsetMinutes');
  if (offsetMinutes !== undefined) patch.offsetMinutes = offsetMinutes;
  const deliveryTime = optionalString(body, 'deliveryTime');
  if (deliveryTime !== undefined) patch.deliveryTime = deliveryTime;
  if (templateId !== undefined) patch.templateId = templateId;
  if (onReachTagId !== undefined) patch.onReachTagId = onReachTagId;

  if (Object.keys(patch).length > 0) {
    try {
      await db
        .update(scenarioSteps)
        .set(patch)
        .where(and(eq(scenarioSteps.id, stepId), eq(scenarioSteps.scenarioId, scenarioId)));
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, 'stepOrder already exists in this scenario');
      throw error;
    }
  }
  const updated = await getStepOfScenario(scenarioId, stepId);
  if (!updated) throw new ApiError(404, 'Step not found');
  return updated;
}

/** 存在しなくても成功。ほかのシナリオのステップは消さない */
export async function deleteStep(scenarioId: string, stepId: string): Promise<void> {
  await db.delete(scenarioSteps).where(and(eq(scenarioSteps.id, stepId), eq(scenarioSteps.scenarioId, scenarioId)));
}

/**
 * 並べ替え。UNIQUE(scenario_id, step_order) にぶつからないよう、負の数を経由して2段階で書く。
 * 分岐先（next_step_on_false）も、動かしたステップの旧→新の番号で書き換える。全部を1つの batch で流す。
 */
export async function reorderSteps(scenarioId: string, body: Record<string, unknown>): Promise<void> {
  const orders = body.orders;
  if (!Array.isArray(orders) || orders.length === 0) throw new ApiError(400, 'orders must be a non-empty array');
  for (const o of orders as Array<Record<string, unknown> | null>) {
    if (!o || typeof o.stepId !== 'string' || typeof o.stepOrder !== 'number' || o.stepOrder < 1) {
      throw new ApiError(400, 'invalid orders entry');
    }
  }
  const entries = orders as Array<{ stepId: string; stepOrder: number }>;

  const existing = await db
    .select({ id: scenarioSteps.id, stepOrder: scenarioSteps.stepOrder })
    .from(scenarioSteps)
    .where(eq(scenarioSteps.scenarioId, scenarioId));
  const oldOrderById = new Map(existing.map((r) => [r.id, r.stepOrder]));
  const oldToNew = new Map<number, number>();
  for (const { stepId, stepOrder } of entries) {
    const oldOrder = oldOrderById.get(stepId);
    if (oldOrder !== undefined && oldOrder !== stepOrder) oldToNew.set(oldOrder, stepOrder);
  }

  const inScenario = (stepId: string) => and(eq(scenarioSteps.id, stepId), eq(scenarioSteps.scenarioId, scenarioId));
  const branch = (value: number) => and(eq(scenarioSteps.scenarioId, scenarioId), eq(scenarioSteps.nextStepOnFalse, value));
  const remaps = [...oldToNew.entries()];
  const statements = [
    ...entries.map((o, i) => db.update(scenarioSteps).set({ stepOrder: -1 - i }).where(inScenario(o.stepId))),
    ...entries.map((o) => db.update(scenarioSteps).set({ stepOrder: o.stepOrder }).where(inScenario(o.stepId))),
    ...remaps.map(([oldOrder], i) => db.update(scenarioSteps).set({ nextStepOnFalse: -1000 - i }).where(branch(oldOrder))),
    ...remaps.map(([, newOrder], i) => db.update(scenarioSteps).set({ nextStepOnFalse: newOrder }).where(branch(-1000 - i))),
  ];
  try {
    const [first, ...rest] = statements;
    await db.batch([first!, ...rest]);
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, 'stepOrder already exists in this scenario');
    throw error;
  }
}

