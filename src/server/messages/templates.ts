import { messageTemplates, templates } from '@schema';
import { db, eq } from 'void/db';
import type { Message } from '../line/types';
import { normalizeStoredMessageType } from './build';

export type TemplateRow = typeof templates.$inferSelect;
export type MessageTemplateRow = typeof messageTemplates.$inferSelect;

export async function getTemplateById(id: string): Promise<TemplateRow | null> {
  const [row] = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  return row ?? null;
}

export async function getMessageTemplateById(id: string): Promise<MessageTemplateRow | null> {
  const [row] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id)).limit(1);
  return row ?? null;
}

export interface ResolvedContent {
  messageType: string;
  messageContent: string;
  templateIdAtSend: string | null;
}

export async function resolveStepContent(step: {
  templateId: string | null;
  messageType: string;
  messageContent: string;
}): Promise<ResolvedContent> {
  if (step.templateId) {
    const tpl = await getTemplateById(step.templateId);
    if (tpl) {
      return {
        messageType: normalizeStoredMessageType(tpl.messageType),
        messageContent: tpl.messageContent,
        templateIdAtSend: step.templateId,
      };
    }
  }
  return { messageType: step.messageType, messageContent: step.messageContent, templateIdAtSend: null };
}

export async function resolveTemplateContent(
  templateId: string | null | undefined,
  inline: { messageType: string; content: string },
): Promise<ResolvedContent> {
  if (templateId) {
    const tpl = await getTemplateById(templateId);
    if (tpl) return { messageType: tpl.messageType, messageContent: tpl.messageContent, templateIdAtSend: templateId };
  }
  return { messageType: inline.messageType, messageContent: inline.content, templateIdAtSend: null };
}

export function defaultFormLinkFlex(formUrl: string): Message {
  return {
    type: 'flex',
    altText: '🎁 特典を受け取る',
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0d1117',
        paddingAll: '20px',
        contents: [
          { type: 'text', text: '🎁', size: '3xl', align: 'center' },
          { type: 'text', text: '特典をお届けします！', weight: 'bold', size: 'lg', color: '#ffffff', align: 'center', margin: 'md' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '20px',
        contents: [
          { type: 'text', text: '下のボタンから特典を\n受け取ってください', size: 'sm', color: '#666666', align: 'center', wrap: true },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        contents: [
          {
            type: 'button',
            action: { type: 'uri', label: '特典を受け取る', uri: formUrl },
            style: 'primary',
            color: '#06C755',
            height: 'md',
          },
        ],
      },
    },
  };
}

export function buildIntroMessage(template: MessageTemplateRow | null, formUrl: string): Message {
  if (!template || !template.messageContent.includes('{formUrl}')) return defaultFormLinkFlex(formUrl);
  const replaced = template.messageContent.replaceAll('{formUrl}', formUrl);
  if (template.messageType === 'text') return { type: 'text', text: replaced };
  try {
    return { type: 'flex', altText: template.name, contents: JSON.parse(replaced) };
  } catch {
    return defaultFormLinkFlex(formUrl);
  }
}
