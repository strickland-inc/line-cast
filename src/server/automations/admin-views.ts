import { ValidationError } from 'void/handler';
import { z } from 'zod';
import { listAutomationLogs, listAutomations, serializeAutomation, serializeAutomationLog, type AutomationRow } from './repo';

export interface AutomationActionSummary {
  types: string[];
  templateReferenceCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function summarizeAutomationActions(actions: unknown): AutomationActionSummary {
  if (!Array.isArray(actions)) return { types: [], templateReferenceCount: 0 };
  const types: string[] = [];
  let templateReferenceCount = 0;
  for (const action of actions) {
    if (!isRecord(action) || typeof action.type !== 'string') continue;
    types.push(action.type);
    if (
      action.type === 'send_message' &&
      isRecord(action.params) &&
      typeof action.params.template_id === 'string' &&
      action.params.template_id.trim().length > 0
    ) {
      templateReferenceCount++;
    }
  }
  return { types, templateReferenceCount };
}

export function automationListItem(row: AutomationRow) {
  const s = serializeAutomation(row);
  const summary = summarizeAutomationActions(s.actions);
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    eventType: s.eventType,
    actionTypes: summary.types,
    templateReferenceCount: summary.templateReferenceCount,
    isActive: s.isActive,
    priority: s.priority,
    lineAccountId: s.lineAccountId,
  };
}

export type AutomationListItem = ReturnType<typeof automationListItem>;

export async function listAutomationsForPage(accountId: string | null): Promise<AutomationListItem[]> {
  return (await listAutomations(accountId)).map(automationListItem);
}

export async function recentAutomationLogs(automationId: string, limit = 20) {
  return (await listAutomationLogs(automationId, limit)).map((row) => {
    const log = serializeAutomationLog(row);
    return { id: log.id, friendId: log.friendId, status: log.status, createdAt: log.createdAt };
  });
}

export type AutomationJsonResult<T> = { ok: true; value: T } | { ok: false; message: string };

export function parseActionsJson(raw: string): AutomationJsonResult<unknown[]> {
  if (!raw.trim()) return { ok: false, message: 'アクションを JSON で入力してください' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: 'アクションの JSON の書き方に誤りがあります。括弧や引用符、カンマを確かめてください' };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, message: 'アクションは1つ以上の要素を持つ配列（[ ] で囲む）で入力してください' };
  }
  if (!parsed.every((a) => isRecord(a) && typeof a.type === 'string' && a.type.length > 0)) {
    return { ok: false, message: '各アクションに type（例 "add_tag"）を入れてください' };
  }
  return { ok: true, value: parsed };
}

export function parseConditionsJson(raw: string): AutomationJsonResult<Record<string, unknown>> {
  if (!raw.trim()) return { ok: true, value: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: '条件の JSON の書き方に誤りがあります。括弧や引用符、カンマを確かめてください' };
  }
  if (!isRecord(parsed)) return { ok: false, message: '条件はオブジェクト（{ } で囲む）で入力してください' };
  return { ok: true, value: parsed };
}

export const automationFormBody = z.object({
  name: z
    .string({ error: 'ルール名を入力してください' })
    .trim()
    .min(1, { error: 'ルール名を入力してください' })
    .max(100, { error: 'ルール名は100文字以内で入力してください' }),
  description: z.string().max(500, { error: '説明は500文字以内で入力してください' }).nullish(),
  eventType: z
    .string({ error: 'イベントタイプを選んでください' })
    .regex(/^[a-z0-9_.]+$/, { error: 'イベントタイプを選んでください' }),
  actionsJson: z.string({ error: 'アクションを JSON で入力してください' }),
  conditionsJson: z.string().nullish(),
  priority: z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isInteger(n) || Math.abs(n) > 1_000_000) {
        ctx.addIssue({ code: 'custom', message: '優先度は整数で入力してください' });
        return z.NEVER;
      }
      return n;
    }),
  isActive: z.boolean().optional(),
  scope: z.enum(['account', 'all'], { error: '対象のアカウントを選んでください' }).optional(),
});

export type AutomationFormBody = z.infer<typeof automationFormBody>;

export function readAutomationJson(body: AutomationFormBody): { actions: unknown[]; conditions: Record<string, unknown> } {
  const actions = parseActionsJson(body.actionsJson);
  const conditions = parseConditionsJson(body.conditionsJson ?? '');
  const errors: Record<string, string> = {};
  if (!actions.ok) errors.actionsJson = actions.message;
  if (!conditions.ok) errors.conditionsJson = conditions.message;
  if (!actions.ok || !conditions.ok) throw new ValidationError(errors);
  return { actions: actions.value, conditions: conditions.value };
}

function prettyJson(raw: string | null): string {
  if (raw == null) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function automationFormValues(row: AutomationRow) {
  const s = serializeAutomation(row);
  return {
    name: s.name,
    description: s.description ?? '',
    eventType: s.eventType,
    actionsJson: prettyJson(row.actions),
    conditionsJson: prettyJson(row.conditions) || '{}',
    priority: String(s.priority),
    isActive: s.isActive,
    scope: (s.lineAccountId ? 'account' : 'all') as 'account' | 'all',
  };
}
