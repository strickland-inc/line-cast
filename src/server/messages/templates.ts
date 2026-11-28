// テンプレートの解決。templates（シナリオ・自動応答・オートメーションが参照）と
// message_templates（流入リンクと計測リンクの intro・特典）の2種類がある。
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
  /** 実際に使った template_id。null はステップ（または行）の値をそのまま使った */
  templateIdAtSend: string | null;
}

/**
 * シナリオのステップの本文。template_id があれば templates の内容を使い、
 * carousel は flex にする。テンプレートが消えていたらステップの値で送る（配信を止めない）。
 */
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

/**
 * 自動応答とオートメーションの本文。template_id があり行があればその内容、無ければ inline の値。
 */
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

/** intro のテンプレートが無いときに送る Flex */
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

/**
 * 計測リンクから友だちになった直後に送る intro。
 * テンプレートの `{formUrl}` をフォームの URL に置き換える。テンプレートが無い、`{formUrl}` を含まない、
 * Flex の JSON が読めないときは既定の Flex にする（フォームを開けないまま終わらせないため）。
 */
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
