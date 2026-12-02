export const SUPPORTED_BROADCAST_VARIABLES: ReadonlySet<string> = new Set(['name', 'liff_id']);

const BROADCAST_VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export function getBroadcastVariables(content: string): string[] {
  return [...new Set([...content.matchAll(BROADCAST_VARIABLE_RE)].map((m) => m[1]!.trim()))];
}

export function getUnsupportedBroadcastVariables(content: string): string[] {
  return getBroadcastVariables(content).filter((name) => !SUPPORTED_BROADCAST_VARIABLES.has(name));
}

export function hasRecipientVariables(content: string): boolean {
  return getBroadcastVariables(content).includes('name');
}

export interface BroadcastRenderContext {
  liffId?: string | null;
  displayName?: string | null;
}

export function renderMessageContent(content: string, context: BroadcastRenderContext): string {
  let result = content;
  if (context.liffId) {
    const liffId = context.liffId;
    result = result.replace(/\{\{\s*liff_id\s*\}\}/g, () => liffId);
  }
  if (context.displayName) {
    const name = context.displayName;
    result = result.replace(/\{\{\s*name\s*\}\}/g, () => name);
  }
  return result;
}

function renderJsonValue(value: unknown, context: BroadcastRenderContext): unknown {
  if (typeof value === 'string') return renderMessageContent(value, context);
  if (Array.isArray(value)) return value.map((item) => renderJsonValue(item, context));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [renderMessageContent(key, context), renderJsonValue(item, context)]),
    );
  }
  return value;
}

export function renderBroadcastMessageContent(messageType: string, content: string, context: BroadcastRenderContext): string {
  if (messageType !== 'flex') return renderMessageContent(content, context);
  return JSON.stringify(renderJsonValue(JSON.parse(content) as unknown, context));
}

export function assertNoUnresolvedBroadcastVariables(content: string): void {
  const unresolved = getBroadcastVariables(content);
  if (unresolved.length > 0) {
    throw new Error(`Unresolved broadcast variables: ${unresolved.map((v) => `{{${v}}}`).join(', ')}`);
  }
}
