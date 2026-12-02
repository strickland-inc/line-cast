import { ssoJti } from '@schema';
import { db, lte } from 'void/db';
import { parseAllowedOrigins, type AdminAuthEnv } from '../auth/admin-config';
import { timingSafeEqual } from '../auth/session';

export const ADMIN_SSO_AUDIENCE = 'admin-sso';
export const ADMIN_SSO_MAX_TTL_SECONDS = 300;
export const ADMIN_SSO_MAX_CLOCK_SKEW_SECONDS = 60;
export const ADMIN_SSO_MIN_SECRET_LENGTH = 32;

const JTI_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/u;
const MAX_SUB_LENGTH = 200;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface AdminSsoPayload {
  aud: string;
  exp: number;
  iat: number;
  jti: string;
  sub?: string;
}

export type AdminSsoRejection =
  | 'malformed'
  | 'bad_signature'
  | 'bad_audience'
  | 'bad_jti'
  | 'bad_sub'
  | 'future_iat'
  | 'ttl_too_long'
  | 'expired';

export type AdminSsoVerifyResult = { ok: true; payload: AdminSsoPayload } | { ok: false; reason: AdminSsoRejection };

function base64UrlEncode(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function base64UrlDecode(value: string): Uint8Array | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacBase64Url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64UrlEncode(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export async function signAdminSsoToken(secret: string, payload: AdminSsoPayload): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  return `${encoded}.${await hmacBase64Url(secret, encoded)}`;
}

export async function verifyAdminSsoToken(secret: string, token: string, nowEpochSeconds: number): Promise<AdminSsoVerifyResult> {
  if (!secret) return { ok: false, reason: 'malformed' };
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { ok: false, reason: 'malformed' };
  const encodedPayload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!signature || !BASE64URL_PATTERN.test(signature) || !BASE64URL_PATTERN.test(encodedPayload)) {
    return { ok: false, reason: 'malformed' };
  }

  if (!timingSafeEqual(await hmacBase64Url(secret, encodedPayload), signature)) return { ok: false, reason: 'bad_signature' };

  const bytes = base64UrlDecode(encodedPayload);
  if (!bytes) return { ok: false, reason: 'malformed' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, reason: 'malformed' };

  const claims = parsed as Record<string, unknown>;
  if (claims.aud !== ADMIN_SSO_AUDIENCE) return { ok: false, reason: 'bad_audience' };
  if (!Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat)) return { ok: false, reason: 'malformed' };
  const exp = claims.exp as number;
  const iat = claims.iat as number;
  if (typeof claims.jti !== 'string' || !JTI_PATTERN.test(claims.jti)) return { ok: false, reason: 'bad_jti' };
  if (claims.sub !== undefined && (typeof claims.sub !== 'string' || claims.sub.length > MAX_SUB_LENGTH)) {
    return { ok: false, reason: 'bad_sub' };
  }
  if (iat > nowEpochSeconds + ADMIN_SSO_MAX_CLOCK_SKEW_SECONDS) return { ok: false, reason: 'future_iat' };
  if (exp <= iat || exp - iat > ADMIN_SSO_MAX_TTL_SECONDS) return { ok: false, reason: 'ttl_too_long' };
  if (exp <= nowEpochSeconds) return { ok: false, reason: 'expired' };

  const payload: AdminSsoPayload = { aud: ADMIN_SSO_AUDIENCE, exp, iat, jti: claims.jti };
  if (typeof claims.sub === 'string') payload.sub = claims.sub;
  return { ok: true, payload };
}

export async function consumeSsoJti(
  jti: string,
  expEpochSeconds: number,
  nowEpochSeconds: number,
): Promise<{ consumed: boolean; purged: number }> {
  const [purge, insert] = await db.batch([
    db.delete(ssoJti).where(lte(ssoJti.exp, nowEpochSeconds)),
    db.insert(ssoJti).values({ jti, exp: expEpochSeconds }).onConflictDoNothing(),
  ]);
  return { consumed: changes(insert) > 0, purged: changes(purge) };
}

function changes(result: unknown): number {
  const meta = (result as { meta?: { changes?: number } } | undefined)?.meta;
  return meta?.changes ?? 0;
}

export function normalizeAdminPublicUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return `${u.origin}${path}`;
  } catch {
    return null;
  }
}

export function adminHomeUrl(env: AdminAuthEnv & { ADMIN_PUBLIC_URL?: string }): string {
  const [firstAllowed] = parseAllowedOrigins(env);
  const publicUrl = normalizeAdminPublicUrl(env.ADMIN_PUBLIC_URL);
  if (firstAllowed) {
    if (publicUrl && new URL(publicUrl).origin === firstAllowed) return publicUrl;
    return firstAllowed;
  }
  return publicUrl ?? '/';
}

export function sanitizeForLog(value: string | undefined): string {
  if (!value) return '-';
  return value.replace(/[^\x20-\x7E]/gu, '?').slice(0, 100);
}
