import type { Context } from 'hono';
import type { AdminSameSite } from './admin-config';
import { CSRF_COOKIE, CSRF_HEADER, csrfCookie, readCookie } from './cookies';
import { timingSafeEqual } from './session';

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function verifyCsrf(c: Context): boolean {
  const header = c.req.header(CSRF_HEADER);
  const expected = readCookie(c, CSRF_COOKIE);
  if (!header || !expected) return false;
  return timingSafeEqual(header, expected);
}

export function issueCsrfToken(c: Context, sameSite: AdminSameSite): string {
  const existing = readCookie(c, CSRF_COOKIE);
  if (existing) return existing;
  const token = crypto.randomUUID();
  c.header('Set-Cookie', csrfCookie(token, sameSite), { append: true });
  return token;
}
