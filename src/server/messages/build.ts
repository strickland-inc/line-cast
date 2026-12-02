import type { FlexContainer, Message } from '../line/types';

export type StoredMessageType = 'text' | 'image' | 'flex' | 'carousel' | (string & {});

export function normalizeStoredMessageType(type: StoredMessageType): string {
  return type === 'carousel' ? 'flex' : type;
}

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

export function cleanEmptyNodes(obj: unknown): void {
  if (!obj || typeof obj !== 'object') return;
  const node = obj as Record<string, unknown>;
  for (const key of ['header', 'body', 'footer']) {
    if (node[key]) cleanEmptyNodes(node[key]);
  }
  if (!Array.isArray(node.contents)) return;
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
