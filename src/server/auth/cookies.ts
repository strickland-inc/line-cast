// 管理画面の cookie。名前、属性、寿命は line-harness-oss と同じ（既存の cookie を無効にしない）。
import type { Context } from 'hono';
import type { AdminSameSite } from './admin-config';

/** 値はログインに使った API キーそのもの（セッション ID ではない）。HttpOnly */
export const SESSION_COOKIE = 'lh_admin_session';
/** CSRF の二重送信用。JS から読めるよう HttpOnly を付けない */
export const CSRF_COOKIE = 'lh_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';
/** 7 日 */
export const SESSION_MAX_AGE = 604800;

/** decodeURIComponent が投げる値（`%` だけなど）は、そのまま返す */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Cookie ヘッダを読む。同じ名前が複数あれば後のものを使う */
export function parseCookieHeader(header: string | undefined | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=');
    if (!rawName) continue;
    cookies[rawName] = safeDecode(rawValue.join('=') || '');
  }
  return cookies;
}

export function readCookie(c: Context, name: string): string | null {
  return parseCookieHeader(c.req.header('Cookie'))[name] || null;
}

/** `Authorization: Bearer <token>` の token。大小文字は区別する */
export function readBearerToken(c: Context): string | null {
  const header = c.req.header('Authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length);
}

export function buildCookie(
  name: string,
  value: string,
  sameSite: AdminSameSite,
  maxAge: number,
  httpOnly: boolean,
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
  if (httpOnly) parts.push('HttpOnly');
  parts.push('Secure', `SameSite=${sameSite}`, `Max-Age=${maxAge}`);
  return parts.join('; ');
}

export function sessionCookie(apiKey: string, sameSite: AdminSameSite): string {
  return buildCookie(SESSION_COOKIE, apiKey, sameSite, SESSION_MAX_AGE, true);
}

export function csrfCookie(token: string, sameSite: AdminSameSite): string {
  return buildCookie(CSRF_COOKIE, token, sameSite, SESSION_MAX_AGE, false);
}

/** 消すときは値を空、Max-Age=0。HttpOnly は lh_admin_session にだけ付ける */
export function expiredCookie(name: string, sameSite: AdminSameSite): string {
  return buildCookie(name, '', sameSite, 0, name === SESSION_COOKIE);
}
