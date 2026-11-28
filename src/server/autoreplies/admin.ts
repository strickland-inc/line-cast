// 自動応答の管理。
// 作成・変更・削除は owner と admin だけ。役割の検査はルートが持つ。
import { autoReplies, automations, lineAccounts } from '@schema';
import { and, asc, db, desc, eq, isNull, or } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { getTemplateById } from '../messages';
import { jstNow } from '../time';
import type { AutoReplyRow } from './match';

export interface EffectiveAccount {
  accountId: string;
  accountName: string;
  status: 'reply' | 'silent' | 'not_applicable';
  via: 'inline' | 'automation' | null;
}

export function serializeAutoReply(row: AutoReplyRow) {
  return {
    id: row.id,
    keyword: row.keyword,
    matchType: row.matchType,
    responseType: row.responseType,
    responseContent: row.responseContent,
    templateId: row.templateId,
    lineAccountId: row.lineAccountId,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
  };
}

const matchType = z.enum(['exact', 'contains'], { error: 'matchType must be exact or contains' });
const nullableString = z.string({ error: 'must be a string' }).nullable();

export const createAutoReplyBody = z
  .object({
    keyword: z.string({ error: 'keyword is required' }).min(1, { error: 'keyword is required' }),
    matchType: matchType.optional(),
    responseType: z.string({ error: 'responseType must be a string' }).optional(),
    responseContent: z.string({ error: 'responseContent must be a string' }).optional(),
    templateId: nullableString.optional(),
    lineAccountId: nullableString.optional(),
  })
  .refine((b) => Boolean(b.templateId) || Boolean(b.responseContent) || b.responseType === 'silent', {
    error: 'templateId or responseContent required (unless responseType=silent)',
  });

export const updateAutoReplyBody = z.object({
  keyword: z.string({ error: 'keyword must be a string' }).min(1, { error: 'keyword is required' }).optional(),
  matchType: matchType.optional(),
  responseType: z.string({ error: 'responseType must be a string' }).optional(),
  responseContent: z.string({ error: 'responseContent must be a string' }).optional(),
  templateId: nullableString.optional(),
  lineAccountId: nullableString.optional(),
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
});

export type CreateAutoReplyBody = z.infer<typeof createAutoReplyBody>;
export type UpdateAutoReplyBody = z.infer<typeof updateAutoReplyBody>;

export async function getAutoReplyById(id: string): Promise<AutoReplyRow | null> {
  const [row] = await db.select().from(autoReplies).where(eq(autoReplies.id, id)).limit(1);
  return row ?? null;
}

async function requireAutoReply(id: string): Promise<AutoReplyRow> {
  const row = await getAutoReplyById(id);
  if (!row) throw new ApiError(404, 'Auto-reply not found');
  return row;
}

/** template_id は templates を外部キーで参照する。無い id は 400（外部キーの違反を 500 にしない） */
async function requireTemplate(templateId: string) {
  const template = await getTemplateById(templateId);
  if (!template) throw new ApiError(400, 'Template not found');
  return template;
}

/**
 * keyword → send_message を持つアカウント付きのオートメーションのアカウント。
 * silent の行でも、同じキーワードのオートメーションがそのアカウントで返信するなら `reply/automation` と出す
 */
async function automationKeywordIndex(): Promise<Map<string, Set<string>>> {
  const rows = await db
    .select({ lineAccountId: automations.lineAccountId, conditions: automations.conditions, actions: automations.actions })
    .from(automations)
    .where(and(eq(automations.isActive, 1), eq(automations.eventType, 'message_received')));
  const index = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.lineAccountId) continue;
    let keyword: string | null = null;
    let sends = false;
    try {
      const conditions = JSON.parse(row.conditions) as { keyword?: string; keyword_exact?: string };
      keyword = conditions.keyword ?? conditions.keyword_exact ?? null;
      const actions = JSON.parse(row.actions) as Array<{ type?: string }>;
      sends = Array.isArray(actions) && actions.some((a) => a?.type === 'send_message');
    } catch {
      continue;
    }
    if (!keyword || !sends) continue;
    const set = index.get(keyword) ?? new Set<string>();
    set.add(row.lineAccountId);
    index.set(keyword, set);
  }
  return index;
}

function effectiveAccounts(
  rule: AutoReplyRow,
  accounts: Array<{ id: string; name: string }>,
  index: Map<string, Set<string>>,
): EffectiveAccount[] {
  return accounts.map((account): EffectiveAccount => {
    const base = { accountId: account.id, accountName: account.name };
    if (rule.lineAccountId && rule.lineAccountId !== account.id) return { ...base, status: 'not_applicable', via: null };
    if (rule.responseType !== 'silent') return { ...base, status: 'reply', via: 'inline' };
    if (index.get(rule.keyword)?.has(account.id)) return { ...base, status: 'reply', via: 'automation' };
    return { ...base, status: 'silent', via: null };
  });
}

/** 一覧（新しい順）。accountId を渡すと、そのアカウントの行とアカウント未指定の行 */
export async function listAutoReplies(accountId?: string) {
  const where = accountId ? or(isNull(autoReplies.lineAccountId), eq(autoReplies.lineAccountId, accountId)) : undefined;
  const [rows, accounts, index] = await Promise.all([
    db.select().from(autoReplies).where(where).orderBy(desc(autoReplies.createdAt)),
    db
      .select({ id: lineAccounts.id, name: lineAccounts.name })
      .from(lineAccounts)
      .where(eq(lineAccounts.isActive, 1))
      .orderBy(asc(lineAccounts.name)),
    automationKeywordIndex(),
  ]);
  return rows.map((row) => ({ ...serializeAutoReply(row), effectiveAccounts: effectiveAccounts(row, accounts, index) }));
}

export async function getAutoReply(id: string) {
  return serializeAutoReply(await requireAutoReply(id));
}

/**
 * 作る。template_id があって本文か型が空なら、テンプレートの今の値を写して保存する
 * （テンプレートを消すと template_id が NULL になり、空の本文を返すのを防ぐ）
 */
export async function createAutoReply(body: CreateAutoReplyBody) {
  let responseType = body.responseType ?? 'text';
  let responseContent = body.responseContent ?? '';
  if (body.templateId) {
    const template = await requireTemplate(body.templateId);
    if (!body.responseType) responseType = template.messageType;
    if (!body.responseContent) responseContent = template.messageContent;
  }
  const id = crypto.randomUUID();
  await db.insert(autoReplies).values({
    id,
    keyword: body.keyword,
    matchType: body.matchType ?? 'exact',
    responseType,
    responseContent,
    templateId: body.templateId ?? null,
    lineAccountId: body.lineAccountId ?? null,
    isActive: 1,
    createdAt: jstNow(),
  });
  return serializeAutoReply(await requireAutoReply(id));
}

/**
 * 送られた項目だけ変える。templateId を渡して responseContent を渡さないと、テンプレートの値で本文
 * （responseType も渡していなければ型も）を上書きする
 */
export async function updateAutoReply(id: string, body: UpdateAutoReplyBody) {
  await requireAutoReply(id);
  const set: Partial<typeof autoReplies.$inferInsert> = {};
  if (body.keyword !== undefined) set.keyword = body.keyword;
  if (body.matchType !== undefined) set.matchType = body.matchType;
  if (body.responseType !== undefined) set.responseType = body.responseType;
  if (body.responseContent !== undefined) set.responseContent = body.responseContent;
  if (body.templateId !== undefined) set.templateId = body.templateId;
  if (body.lineAccountId !== undefined) set.lineAccountId = body.lineAccountId;
  if (body.isActive !== undefined) set.isActive = body.isActive ? 1 : 0;
  if (body.templateId) {
    const template = await requireTemplate(body.templateId);
    if (body.responseContent === undefined) {
      set.responseContent = template.messageContent;
      if (body.responseType === undefined) set.responseType = template.messageType;
    }
  }
  if (Object.keys(set).length > 0) await db.update(autoReplies).set(set).where(eq(autoReplies.id, id));
  return serializeAutoReply(await requireAutoReply(id));
}

export async function deleteAutoReply(id: string): Promise<void> {
  await requireAutoReply(id);
  await db.delete(autoReplies).where(eq(autoReplies.id, id));
}
