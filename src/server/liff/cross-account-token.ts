import { env } from 'void/env';

const encoder = new TextEncoder();
export const CROSS_ACCOUNT_TOKEN_TTL_SECONDS = 15 * 60;

function base64Url(bytes: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64Url(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

export async function signCrossAccountToken(input: {
  userId: string;
  targetAccountId: string;
  expiresAtEpochSeconds?: number;
}): Promise<string> {
  const expiresAt = input.expiresAtEpochSeconds ?? Math.floor(Date.now() / 1000) + CROSS_ACCOUNT_TOKEN_TTL_SECONDS;
  const payload = `v1.${expiresAt}.${input.userId}.${input.targetAccountId}`;
  return `${payload}.${await hmac(env.LINE_CHANNEL_SECRET, payload)}`;
}

export async function verifyCrossAccountToken(
  token: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): Promise<{ userId: string; targetAccountId: string } | null> {
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [version, expiresRaw, userId, targetAccountId, supplied] = parts as [string, string, string, string, string];
  const expiresAt = Number.parseInt(expiresRaw, 10);
  if (!Number.isFinite(expiresAt) || expiresAt < nowEpochSeconds || !userId || !targetAccountId) return null;
  const expected = await hmac(env.LINE_CHANNEL_SECRET, `${version}.${expiresRaw}.${userId}.${targetAccountId}`);
  if (expected.length !== supplied.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0 ? { userId, targetAccountId } : null;
}
