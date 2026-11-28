// ステップの条件と日時の検査。失敗は ApiError(400) で投げる。
import { ApiError } from '../http';
import { SUPPORTED_CONDITION_TYPES, isSupportedConditionType } from '../scenarios/conditions';
import type { DeliveryMode } from '../scenarios/schedule';

export const DELIVERY_MODES: readonly DeliveryMode[] = ['relative', 'elapsed', 'absolute_time'];
export const TRIGGER_TYPES = ['friend_add', 'tag_added', 'manual'] as const;
export const STEP_MESSAGE_TYPES = ['text', 'image', 'flex'] as const;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 本文を JSON として読む。オブジェクトでなければ空のオブジェクト。壊れた JSON は 400 */
export async function readJsonObject(req: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

/** 条件の型と値の組。型が空なら何もしない。metadata_* は `{"key":..,"value":..}` の JSON */
export function assertStepCondition(conditionType: unknown, conditionValue: unknown): void {
  if (conditionType == null || conditionType === '') return;
  if (!isSupportedConditionType(conditionType)) {
    throw new ApiError(
      400,
      `Unsupported conditionType "${String(conditionType)}" (supported: ${SUPPORTED_CONDITION_TYPES.join(', ')})`,
    );
  }
  if (typeof conditionValue !== 'string' || conditionValue === '') {
    throw new ApiError(400, 'conditionValue must be a non-empty string when conditionType is set');
  }
  if (conditionType === 'metadata_equals' || conditionType === 'metadata_not_equals') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(conditionValue);
    } catch {
      throw new ApiError(400, 'conditionValue for metadata_* must be valid JSON');
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      typeof (parsed as { key?: unknown }).key !== 'string' ||
      !('value' in parsed)
    ) {
      throw new ApiError(400, 'conditionValue for metadata_* must be JSON {"key": "...", "value": ...}');
    }
  }
}

export interface StepScheduleInput {
  delayMinutes?: unknown;
  offsetDays?: unknown;
  offsetMinutes?: unknown;
  deliveryTime?: unknown;
}

const isNonNegative = (v: unknown): v is number => typeof v === 'number' && v >= 0;

/** シナリオの delivery_mode ごとに、許す日時の項目を確かめる */
export function assertStepSchedule(mode: DeliveryMode, body: StepScheduleInput): void {
  if (mode === 'relative') {
    if (body.offsetDays != null || body.offsetMinutes != null || body.deliveryTime != null) {
      throw new ApiError(400, 'relative mode: only delayMinutes is allowed');
    }
    if (!isNonNegative(body.delayMinutes)) throw new ApiError(400, 'relative mode: delayMinutes (>=0) is required');
    return;
  }
  if (mode === 'elapsed') {
    if (body.delayMinutes != null || body.deliveryTime != null) {
      throw new ApiError(400, 'elapsed mode: only offsetDays + offsetMinutes are allowed');
    }
    if (!isNonNegative(body.offsetDays)) throw new ApiError(400, 'elapsed mode: offsetDays (>=0) is required');
    if (!isNonNegative(body.offsetMinutes) || body.offsetMinutes >= 1440) {
      throw new ApiError(400, 'elapsed mode: offsetMinutes (0..1439) is required');
    }
    return;
  }
  if (body.delayMinutes != null || body.offsetMinutes != null) {
    throw new ApiError(400, 'absolute_time mode: only offsetDays + deliveryTime are allowed');
  }
  if (!isNonNegative(body.offsetDays)) throw new ApiError(400, 'absolute_time mode: offsetDays (>=0) is required');
  if (typeof body.deliveryTime !== 'string' || !HHMM_RE.test(body.deliveryTime)) {
    throw new ApiError(400, 'absolute_time mode: deliveryTime must match HH:MM');
  }
}

/** 本文の型。不正は D1 の CHECK に任せず 400 */
export function assertStepMessageType(value: unknown): asserts value is (typeof STEP_MESSAGE_TYPES)[number] {
  if (!(STEP_MESSAGE_TYPES as readonly unknown[]).includes(value)) {
    throw new ApiError(400, 'messageType must be text, image, or flex');
  }
}

export function assertTriggerType(value: unknown): asserts value is (typeof TRIGGER_TYPES)[number] {
  if (!(TRIGGER_TYPES as readonly unknown[]).includes(value)) {
    throw new ApiError(400, `triggerType must be one of: ${TRIGGER_TYPES.join(', ')}`);
  }
}

/** 文字列か null。それ以外の型は undefined（触らない）として扱わず 400 にする */
export function optionalString(body: Record<string, unknown>, key: string): string | null | undefined {
  const v = body[key];
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string') throw new ApiError(400, `${key} must be a string`);
  return v;
}

export function optionalInt(body: Record<string, unknown>, key: string): number | null | undefined {
  const v = body[key];
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new ApiError(400, `${key} must be an integer`);
  return v;
}
