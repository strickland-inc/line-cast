// CSRF の二重送信検査。cookie で認証した変更系（GET・HEAD・OPTIONS 以外）だけに掛ける。
// Bearer の呼び出し（SDK、MCP）は、ブラウザから Authorization ヘッダを付けさせられないので対象外。
import type { Context } from 'hono';
import type { AdminSameSite } from './admin-config';
import { CSRF_COOKIE, CSRF_HEADER, csrfCookie, readCookie } from './cookies';
import { timingSafeEqual } from './session';

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** ヘッダ `X-CSRF-Token` と cookie `lh_csrf` が一致するか */
export function verifyCsrf(c: Context): boolean {
  const header = c.req.header(CSRF_HEADER);
  const expected = readCookie(c, CSRF_COOKIE);
  if (!header || !expected) return false;
  return timingSafeEqual(header, expected);
}

/**
 * 現在の CSRF トークンを返す。cookie `lh_csrf` が無いときだけ新しく作り、Set-Cookie に足す
 * （`GET /api/auth/session` の挙動）。
 */
export function issueCsrfToken(c: Context, sameSite: AdminSameSite): string {
  const existing = readCookie(c, CSRF_COOKIE);
  if (existing) return existing;
  const token = crypto.randomUUID();
  c.header('Set-Cookie', csrfCookie(token, sameSite), { append: true });
  return token;
}
