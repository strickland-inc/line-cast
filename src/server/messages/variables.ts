// 1人宛ての本文の変数展開。
// シナリオ、即時の step 1、自動応答が使う。一斉配信は render.ts（{{name}} と {{liff_id}} だけ）。
//
// - Flex と image（どちらも JSON）では、差し込む値を JSON の文字列としてエスケープする。
//   名前や metadata に `"`・`\`・改行があっても JSON が壊れない
// - 置換は関数で行う。文字列で置換すると、名前の `$&` などが置換の記号として働く

export interface VariableFriend {
  id: string;
  displayName: string | null;
  /** friends.user_id（UUID） */
  userId: string | null;
  refCode?: string | null;
  /** 解決済みの metadata（resolveFriendMetadata の結果）か、friends.metadata の文字列 */
  metadata?: Record<string, unknown> | string | null;
}

export interface ExpandOptions {
  /** `{{auth_url:}}` の組み立てに使う Worker の URL。無ければ `{{auth_url:}}` を置換しない */
  workerUrl?: string;
  /** 本文の型。flex のときだけ条件ブロックを消したあとの `,,`・`[,`・`,]` を直す */
  messageType?: string;
  /** 送るアカウントの LIFF ID。無ければ `{{form_url:}}` を置換しない（リンクの消えた本文を届けないため） */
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

/**
 * 対応する変数:
 * `{{name}}`、`{{uid}}`、`{{friend_id}}`、`{{ref}}`、`{{#if_ref}}…{{/if_ref}}`、
 * `{{#if_metadata.KEY}}…{{/if_metadata.KEY}}`、`{{metadata.KEY}}`（配列は `, ` でつなぐ）、
 * `{{form_url:ID}}`、`{{auth_url:CHANNEL_ID}}`。それ以外（`{{liff_id}}` など）は残す。
 */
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
  // Flex だけ: 条件ブロックで配列の要素を消したあとの JSON を直す。text でやると利用者の本文を書き換えてしまう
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
