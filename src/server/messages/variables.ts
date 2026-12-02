export interface VariableFriend {
  id: string;
  displayName: string | null;
  userId: string | null;
  refCode?: string | null;
  metadata?: Record<string, unknown> | string | null;
}

export interface ExpandOptions {
  workerUrl?: string;
  messageType?: string;
  liffId?: string | null;
}

function parseMeta(metadata: VariableFriend['metadata']): Record<string, unknown> {
  if (!metadata) return {};
  if (typeof metadata !== 'string') return metadata;
  try {
    const parsed: unknown = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function jsonEscape(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export function expandVariables(content: string, friend: VariableFriend, options: ExpandOptions = {}): string {
  const isJson = options.messageType === 'flex' || options.messageType === 'image' || options.messageType === 'carousel';
  const value = (raw: string): string => (isJson ? jsonEscape(raw) : raw);
  const meta = parseMeta(friend.metadata);

  let result = content;
  result = result.replace(/\{\{name\}\}/g, () => value(friend.displayName || ''));
  result = result.replace(/\{\{uid\}\}/g, () => value(friend.userId || ''));
  result = result.replace(/\{\{friend_id\}\}/g, () => value(friend.id));
  result = result.replace(/\{\{ref\}\}/g, () => value(friend.refCode || ''));
  result = friend.refCode
    ? result.replace(/\{\{#if_ref\}\}([\s\S]*?)\{\{\/if_ref\}\}/g, (_m, inner: string) => inner)
    : result.replace(/\{\{#if_ref\}\}[\s\S]*?\{\{\/if_ref\}\}/g, '');
  result = result.replace(
    /\{\{#if_metadata\.([^}]+)\}\}([\s\S]*?)\{\{\/if_metadata\.\1\}\}/g,
    (_m, key: string, inner: string) => {
      const v = meta[key];
      return v == null || v === '' ? '' : inner;
    },
  );
  if (options.messageType === 'flex' || options.messageType === 'carousel') {
    result = result.replace(/,\s*,/g, ',');
    result = result.replace(/\[\s*,/g, '[');
    result = result.replace(/,\s*\]/g, ']');
  }
  result = result.replace(/\{\{metadata\.([^}]+)\}\}/g, (_m, key: string) => {
    const v = meta[key];
    if (v == null) return '';
    return value(Array.isArray(v) ? v.join(', ') : String(v));
  });
  if (options.liffId) {
    const liffId = options.liffId;
    result = result.replace(/\{\{form_url:([^}]+)\}\}/g, (_m, formId: string) =>
      value(`https://liff.line.me/${liffId}?page=form&id=${formId.trim()}`),
    );
  }
  if (options.workerUrl) {
    const origin = options.workerUrl;
    result = result.replace(/\{\{auth_url:([^}]+)\}\}/g, (_m, channelId: string) => {
      const params = new URLSearchParams({ account: channelId, ref: 'cross-link' });
      if (friend.userId) params.set('uid', friend.userId);
      return value(`${origin}/auth/line?${params.toString()}`);
    });
  }
  return result;
}
