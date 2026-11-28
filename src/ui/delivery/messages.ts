// メッセージの種別と本文の扱い。保存の形は src/server/messages/build.ts の buildMessage と同じ
// （text はそのまま、image は {originalContentUrl, previewImageUrl} の JSON、flex・carousel は Flex の JSON）。

export type MessageType = 'text' | 'image' | 'flex' | 'carousel';

export const MESSAGE_TYPE_LABEL: Record<MessageType, string> = {
  text: 'テキスト',
  image: '画像',
  flex: 'Flex メッセージ',
  carousel: 'カルーセル',
};

export function messageTypeLabel(type: string | null | undefined): string {
  return (type && MESSAGE_TYPE_LABEL[type as MessageType]) || type || '—';
}

export interface ImageContent {
  originalContentUrl: string;
  previewImageUrl: string;
}

export function parseImageContent(content: string): ImageContent {
  try {
    const parsed = JSON.parse(content) as Partial<ImageContent>;
    return {
      originalContentUrl: typeof parsed.originalContentUrl === 'string' ? parsed.originalContentUrl : '',
      previewImageUrl: typeof parsed.previewImageUrl === 'string' ? parsed.previewImageUrl : '',
    };
  } catch {
    return { originalContentUrl: '', previewImageUrl: '' };
  }
}

export function buildImageContent(original: string, preview: string): string {
  return JSON.stringify({ originalContentUrl: original, previewImageUrl: preview || original });
}

/** JSON として読めて、オブジェクトなら返す */
export function parseJsonObject(content: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const HTTPS_RE = /^https:\/\/\S+$/;

/**
 * 保存の前の検査。誤りがあれば日本語の文、無ければ null。
 * LINE の制約: 画像の URL は https、Flex は bubble か carousel のオブジェクト。
 */
export function validateMessageContent(type: string, content: string): string | null {
  if (!content.trim()) return type === 'image' ? '画像の URL を入力するか、画像をアップロードしてください。' : '本文を入力してください。';
  if (type === 'text') return content.length > 5000 ? 'テキストは 5,000 字以内にしてください。' : null;
  if (type === 'image') {
    const image = parseImageContent(content);
    if (!image.originalContentUrl) return '画像の URL を入力するか、画像をアップロードしてください。';
    if (!HTTPS_RE.test(image.originalContentUrl)) return '画像の URL は https:// で始まる形にしてください。';
    if (image.previewImageUrl && !HTTPS_RE.test(image.previewImageUrl)) return 'プレビュー画像の URL は https:// で始まる形にしてください。';
    return null;
  }
  if (type === 'flex' || type === 'carousel') {
    const parsed = parseJsonObject(content);
    if (!parsed) return 'Flex メッセージの JSON が不正です。JSON として読める形にしてください。';
    const container = parsed.type === 'flex' && parsed.contents && typeof parsed.contents === 'object' ? (parsed.contents as Record<string, unknown>) : parsed;
    if (container.type !== 'bubble' && container.type !== 'carousel') {
      return 'Flex メッセージの JSON は "type": "bubble" か "type": "carousel" から始めてください。';
    }
    return null;
  }
  return null;
}

/** 一覧に出す本文の要約（テキストは先頭、画像と Flex は種別の名前） */
export function summarizeContent(type: string, content: string, max = 60): string {
  if (type === 'text') return content.length > max ? `${content.slice(0, max)}…` : content;
  if (type === 'image') return `画像：${parseImageContent(content).originalContentUrl || '（URL なし）'}`;
  const parsed = parseJsonObject(content);
  const alt = parsed && typeof parsed.altText === 'string' ? parsed.altText : firstFlexText(parsed);
  return `${messageTypeLabel(type)}${alt ? `：${alt.slice(0, max)}` : ''}`;
}

/** Flex の中の最初の text（通知文の代わり） */
export function firstFlexText(node: unknown, depth = 0): string | null {
  if (depth > 12 || !node || typeof node !== 'object') return null;
  const n = node as Record<string, unknown>;
  if (n.type === 'text' && typeof n.text === 'string') return n.text;
  for (const key of ['header', 'hero', 'body', 'footer']) {
    const found = firstFlexText(n[key], depth + 1);
    if (found) return found;
  }
  if (Array.isArray(n.contents)) {
    for (const child of n.contents) {
      const found = firstFlexText(child, depth + 1);
      if (found) return found;
    }
  } else if (n.contents) {
    return firstFlexText(n.contents, depth + 1);
  }
  return null;
}
