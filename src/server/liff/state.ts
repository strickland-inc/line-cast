// LINE ログインの OAuth の state（`/auth/line`・`/auth/oauth` が作り、`/auth/callback` が読む）。
// 形は `<base64url(JSON)>.<HMAC-SHA256 base64url>`。JSON に期限 `exp`（秒）を入れ、改ざんと使い回しを防ぐ。
// 鍵は env の LINE_CHANNEL_SECRET。署名が合わないか期限切れの state は、空の state として扱う。
import { env } from 'void/env';

export const OAUTH_STATE_TTL_SECONDS = 30 * 60;
const LABEL = 'linecast:oauth-state:';

export interface OAuthState {
  ref: string;
  redirect: string;
  form: string;
  gate: string;
  xh: string;
  gclid: string;
  fbclid: string;
  twclid: string;
  ttclid: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  /** Messaging API の channel_id（`?account=` か、プールで選んだアカウント） */
  account: string;
  /** 結び付ける users.id。callback で存在を確かめてから使う */
  uid: string;
  ig: string;
  iga: string;
  igan: string;
}

const KEYS: readonly (keyof OAuthState)[] = [
  'ref', 'redirect', 'form', 'gate', 'xh', 'gclid', 'fbclid', 'twclid', 'ttclid',
  'utmSource', 'utmMedium', 'utmCampaign', 'account', 'uid', 'ig', 'iga', 'igan',
];

export function emptyOAuthState(): OAuthState {
  return Object.fromEntries(KEYS.map((k) => [k, ''])) as unknown as OAuthState;
}

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function fromBase64Url(value: string): Uint8Array {
  const b64 = value.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (ch) => ch.charCodeAt(0));
}

async function sign(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.LINE_CHANNEL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(LABEL + payload))));
}

export async function encodeOAuthState(state: OAuthState, nowEpochSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ ...state, exp: nowEpochSeconds + OAUTH_STATE_TTL_SECONDS })));
  return `${payload}.${await sign(payload)}`;
}

/** 署名と期限が合えば中身を返す。合わなければ null（呼び出し側は空の state として進める） */
export async function decodeOAuthState(raw: string | undefined, nowEpochSeconds = Math.floor(Date.now() / 1000)): Promise<OAuthState | null> {
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const supplied = raw.slice(dot + 1);
  const expected = await sign(payload);
  if (expected.length !== supplied.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  if (diff !== 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.exp !== 'number' || record.exp < nowEpochSeconds) return null;
  const state = emptyOAuthState();
  for (const key of KEYS) if (typeof record[key] === 'string') state[key] = record[key];
  return state;
}
