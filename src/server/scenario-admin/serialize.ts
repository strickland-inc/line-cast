// シナリオの API の応答の形。
import type { FriendScenarioRow, ScenarioRow, ScenarioStepRow } from '../scenarios/repo';

/** 形 S。lineAccountId が null は全アカウント共通のシナリオ */
export function serializeScenario(row: ScenarioRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    triggerType: row.triggerType,
    triggerTagId: row.triggerTagId,
    lineAccountId: row.lineAccountId ?? null,
    isActive: Boolean(row.isActive),
    deliveryMode: row.deliveryMode ?? 'relative',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeStep(row: ScenarioStepRow) {
  return {
    id: row.id,
    scenarioId: row.scenarioId,
    stepOrder: row.stepOrder,
    delayMinutes: row.delayMinutes,
    offsetDays: row.offsetDays ?? null,
    offsetMinutes: row.offsetMinutes ?? null,
    deliveryTime: row.deliveryTime ?? null,
    messageType: row.messageType,
    messageContent: row.messageContent,
    conditionType: row.conditionType ?? null,
    conditionValue: row.conditionValue ?? null,
    nextStepOnFalse: row.nextStepOnFalse ?? null,
    templateId: row.templateId ?? null,
    onReachTagId: row.onReachTagId ?? null,
    createdAt: row.createdAt,
  };
}

export function serializeFriendScenario(row: FriendScenarioRow) {
  return {
    id: row.id,
    friendId: row.friendId,
    scenarioId: row.scenarioId,
    currentStepOrder: row.currentStepOrder,
    status: row.status,
    startedAt: row.startedAt,
    nextDeliveryAt: row.nextDeliveryAt,
    updatedAt: row.updatedAt,
  };
}
