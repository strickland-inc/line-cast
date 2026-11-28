// 外部 SSO（GET /admin/sso）。外の発行元が作った短命の署名つきトークンを、owner の管理画面セッションに換える。
// トークンの形は外部の発行元が実装しているので、一字も変えない:
//
//   token     = base64url(payloadJson) "." base64url(HMAC-SHA256(key=ADMIN_SSO_SECRET, msg=base64url(payloadJson)))
//   payload   = { aud: 'admin-sso', exp, iat, jti, sub? }（exp と iat は unix 秒の整数）
//
// base64url は `=` なし、`-` と `_`。署名は JSON ではなく符号化した文字列に掛ける（JWS と同じ）。
// 使い捨ては D1 の sso_jti（jti を主キー）で守る。ADMIN_SSO_SECRET を持つ者は owner のセッションを作れる。
import { ssoJti } from '@schema';
import { db, lte } from 'void/db';
import { parseAllowedOrigins, type AdminAuthEnv } from '../auth/admin-config';
import { timingSafeEqual } from '../auth/session';

export const ADMIN_SSO_AUDIENCE = 'admin-sso';
/** 有効期間（exp - iat）の上限。URL に載るので長くしない */
export const ADMIN_SSO_MAX_TTL_SECONDS = 300;
/** 発行元の時計が進んでいるときの許容 */
export const ADMIN_SSO_MAX_CLOCK_SKEW_SECONDS = 60;
/** ADMIN_SSO_SECRET の最短の長さ（文字） */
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

/** 断った理由。監査のログにだけ残し、利用者には返さない */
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

/** 発行の参考実装（テストと、TypeScript で書く発行元のため） */
export async function signAdminSsoToken(secret: string, payload: AdminSsoPayload): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  return `${encoded}.${await hmacBase64Url(secret, encoded)}`;
}

/**
 * 署名と中身を確かめる。順は 形 → 署名（時間一定の比較）→ JSON → aud → exp/iat が整数 → jti → sub →
 * iat が先すぎない → 有効期間 → 期限切れ。使い捨ての検査は consumeSsoJti で別に行う。
 */
export async function verifyAdminSsoToken(secret: string, token: string, nowEpochSeconds: number): Promise<AdminSsoVerifyResult> {
  if (!secret) return { ok: false, reason: 'malformed' };
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { ok: false, reason: 'malformed' };
  const encodedPayload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!signature || !BASE64URL_PATTERN.test(signature) || !BASE64URL_PATTERN.test(encodedPayload)) {
    return { ok: false, reason: 'malformed' };
  }

  // 署名を確かめる前の値を JSON.parse に渡さない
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

/**
 * jti を使い済みにする。期限の過ぎた行の削除と INSERT OR IGNORE を 1 回の batch で流す。
 * consumed が false ならリプレイ。例外（テーブルが無いなど）は呼び出し側が 500 で閉じる。
 */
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

/**
 * ADMIN_PUBLIC_URL を飛び先として正規化する。パスは残し、末尾の `/` を除く。パスが `/` だけなら origin だけ。
 * CORS 用の normalizeOrigin と違い、パスまで持つ。
 */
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

/**
 * セッションを張ったあとの飛び先。設定の値だけから決め、要求の値は使わない（開いたリダイレクトにしない）。
 * 1. ADMIN_ORIGIN の最初の origin と ADMIN_PUBLIC_URL の origin が同じなら ADMIN_PUBLIC_URL（パス込み）
 * 2. ADMIN_ORIGIN の最初の origin
 * 3. ADMIN_PUBLIC_URL
 * 4. `/`
 */
export function adminHomeUrl(env: AdminAuthEnv & { ADMIN_PUBLIC_URL?: string }): string {
  const [firstAllowed] = parseAllowedOrigins(env);
  const publicUrl = normalizeAdminPublicUrl(env.ADMIN_PUBLIC_URL);
  if (firstAllowed) {
    if (publicUrl && new URL(publicUrl).origin === firstAllowed) return publicUrl;
    return firstAllowed;
  }
  return publicUrl ?? '/';
}

/** 発行元が入れた文字を、ログの偽装ができない範囲と長さに収める */
export function sanitizeForLog(value: string | undefined): string {
  if (!value) return '-';
  return value.replace(/[^\x20-\x7E]/gu, '?').slice(0, 100);
}
