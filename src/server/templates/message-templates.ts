// 流入リンク・計測リンクの intro と特典に使うテンプレート（message_templates）の管理 API。
import { messageTemplates } from '@schema';
import { asc, db, eq } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type MessageTemplateRow = typeof messageTemplates.$inferSelect;

export function serializeMessageTemplate(row: MessageTemplateRow) {
  return {
    id: row.id,
    name: row.name,
    messageType: row.messageType,
    messageContent: row.messageContent,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const messageTemplateBody = z.object(
  {
    name: z.unknown().optional(),
    messageType: z.unknown().optional(),
    messageContent: z.unknown().optional(),
  },
  { error: 'Invalid JSON body' },
);
type Body = z.infer<typeof messageTemplateBody>;

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

function checkType(value: string): 'text' | 'flex' {
  if (value !== 'text' && value !== 'flex') throw new ApiError(400, 'messageType must be text or flex');
  return value;
}

function checkFlexJson(type: string, content: string): void {
  if (type !== 'flex') return;
  try {
    JSON.parse(content);
  } catch {
    throw new ApiError(400, 'messageContent must be valid JSON for flex type');
  }
}

/** 名前の順 */
export async function listMessageTemplates(): Promise<MessageTemplateRow[]> {
  return db.select().from(messageTemplates).orderBy(asc(messageTemplates.name));
}

export async function requireMessageTemplate(id: string): Promise<MessageTemplateRow> {
  const [row] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id)).limit(1);
  if (!row) throw new ApiError(404, 'Not found');
  return row;
}

export async function createMessageTemplate(body: Body): Promise<MessageTemplateRow> {
  const name = str(body.name);
  const messageType = str(body.messageType);
  const messageContent = str(body.messageContent);
  if (!name || !messageType || !messageContent) {
    throw new ApiError(400, 'name, messageType, messageContent are required');
  }
  const type = checkType(messageType);
  checkFlexJson(type, messageContent);
  const now = jstNow();
  const [row] = await db
    .insert(messageTemplates)
    .values({ id: crypto.randomUUID(), name, messageType: type, messageContent, createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

/** 送った項目だけ変える。更新のあとの型が flex なら、本文を JSON として確かめる */
export async function updateMessageTemplate(id: string, body: Body): Promise<MessageTemplateRow> {
  const messageType = str(body.messageType);
  if (messageType) checkType(messageType);
  const existing = await requireMessageTemplate(id);
  const name = str(body.name) ?? existing.name;
  const type = (messageType ? (messageType as 'text' | 'flex') : undefined) ?? existing.messageType;
  const content = str(body.messageContent) ?? existing.messageContent;
  checkFlexJson(type, content);
  const [row] = await db
    .update(messageTemplates)
    .set({ name, messageType: type, messageContent: content, updatedAt: jstNow() })
    .where(eq(messageTemplates.id, id))
    .returning();
  if (!row) throw new ApiError(404, 'Not found');
  return row;
}

/** 削除。無ければ 404。参照（entry_routes、tracked_links）は FK の ON DELETE SET NULL */
export async function deleteMessageTemplate(id: string): Promise<void> {
  const result = await db.delete(messageTemplates).where(eq(messageTemplates.id, id)).run();
  if ((result.meta?.changes ?? 0) === 0) throw new ApiError(404, 'Not found');
}
