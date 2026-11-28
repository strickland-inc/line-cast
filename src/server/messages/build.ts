// 保存してある本文（message_type と message_content）から LINE のメッセージを組み立てる。
import type { FlexContainer, Message } from '../line/types';

/** 保存の型。templates は carousel も持つ。carousel は Flex のカルーセルとして送る */
export type StoredMessageType = 'text' | 'image' | 'flex' | 'carousel' | (string & {});

/** templates の carousel を、scenario_steps の CHECK（text・image・flex）に合わせて flex にする */
export function normalizeStoredMessageType(type: StoredMessageType): string {
  return type === 'carousel' ? 'flex' : type;
}

/** Flex の通知文。最初の text 要素の先頭 100 文字、無ければ「お知らせ」 */
export function extractFlexAltText(contents: unknown): string {
  return findFirstText(contents, 0) ?? 'お知らせ';
}

function findFirstText(obj: unknown, depth: number): string | null {
  if (depth > 10 || !obj || typeof obj !== 'object') return null;
  const node = obj as Record<string, unknown>;
  if (node.type === 'text' && typeof node.text === 'string') return node.text.slice(0, 100);
  if (Array.isArray(node.contents)) {
    for (const child of node.contents) {
      const found = findFirstText(child, depth + 1);
      if (found) return found;
    }
  }
  for (const key of ['header', 'body', 'footer']) {
    if (node[key]) {
      const found = findFirstText(node[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 条件ブロックや空の metadata で空になった Flex の要素を消す（その場で書き換える）。
 * - 空の text 要素
 * - text を2つ以上持つ箱（「ラベルと値」の行）で、どれかの text が空のもの
 */
export function cleanEmptyNodes(obj: unknown): void {
  if (!obj || typeof obj !== 'object') return;
  const node = obj as Record<string, unknown>;
  for (const key of ['header', 'body', 'footer']) {
    if (node[key]) cleanEmptyNodes(node[key]);
  }
  if (!Array.isArray(node.contents)) return;
  // 箱は子を掃除する前に見る。子を先に掃除すると、値の text が先に消えて
  // 「ラベルだけの行」が残る
  node.contents = (node.contents as unknown[]).filter((c) => {
    if (!c || typeof c !== 'object') return true;
    const child = c as Record<string, unknown>;
    if (child.type === 'text') return typeof child.text === 'string' && child.text.trim().length > 0;
    if (child.type === 'box' && Array.isArray(child.contents)) {
      const texts = (child.contents as Array<Record<string, unknown>>).filter((t) => t?.type === 'text');
      if (texts.length >= 2 && texts.some((t) => typeof t.text === 'string' && t.text.trim() === '')) return false;
    }
    return true;
  });
  for (const child of node.contents as unknown[]) cleanEmptyNodes(child);
}

/**
 * 保存の型と本文から1通のメッセージを作る。
 * - text: そのまま
 * - image: `{ originalContentUrl, previewImageUrl }` の JSON。読めなければ text に落とす
 * - flex・carousel: Flex の JSON。空の要素を消し、通知文は `altText` か最初の text。読めなければ text に落とす
 * - それ以外: text
 */
export function buildMessage(messageType: StoredMessageType, content: string, altText?: string): Message {
  const type = normalizeStoredMessageType(messageType);
  if (type === 'image') {
    try {
      const parsed = JSON.parse(content) as { originalContentUrl: string; previewImageUrl: string };
      return { type: 'image', originalContentUrl: parsed.originalContentUrl, previewImageUrl: parsed.previewImageUrl };
    } catch {
      return { type: 'text', text: content };
    }
  }
  if (type === 'flex') {
    try {
      const contents = JSON.parse(content) as FlexContainer;
      cleanEmptyNodes(contents);
      return { type: 'flex', altText: altText || extractFlexAltText(contents), contents };
    } catch {
      return { type: 'text', text: content };
    }
  }
  return { type: 'text', text: content };
}
