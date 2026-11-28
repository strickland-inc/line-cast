// 管理画面のセッション。cookie `lh_admin_session` の値は API キーそのもの。
// 照合は Bearer と同じ authenticateApiToken を通るので、cookie と Bearer は同じ鍵を受ける。
// キーを再発行すると、古いキーで張った cookie はその時点で無効になる。
import { staffMembers } from '@schema';
import type { Context } from 'hono';
import { and, db, eq } from 'void/db';
import { env } from 'void/env';
import { resolveAdminAuthConfig, type AdminSameSite } from './admin-config';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  csrfCookie,
  expiredCookie,
  readBearerToken,
  readCookie,
  sessionCookie,
} from './cookies';
import { ENV_OWNER, type AuthenticatedStaff } from './types';

/** 時間が一定の文字列比較 */
export function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i] ?? 0) ^ y[i]!;
  return diff === 0;
}

/**
 * API キーをスタッフに解決する。照合の順:
 * 1. staff_members.api_key（is_active = 1 のものだけ）
 * 2. env API_KEY → owner
 * 3. env LEGACY_API_KEY（API_KEY と違う値のときだけ）→ owner。通ったらログに残す
 */
export async function authenticateApiToken(token: string | null | undefined): Promise<AuthenticatedStaff | null> {
  if (!token) return null;

  const [staff] = await db
    .select({ id: staffMembers.id, name: staffMembers.name, role: staffMembers.role })
    .from(staffMembers)
    .where(and(eq(staffMembers.apiKey, token), eq(staffMembers.isActive, 1)))
    .limit(1);
  if (staff) return { id: staff.id, name: staff.name, role: staff.role };

  const apiKey = env.API_KEY;
  if (apiKey && timingSafeEqual(token, apiKey)) return { ...ENV_OWNER };

  const legacy = env.LEGACY_API_KEY;
  if (legacy && legacy !== apiKey && timingSafeEqual(token, legacy)) {
    console.log('[auth] accept_via=LEGACY_API_KEY');
    return { ...ENV_OWNER };
  }
  return null;
}

/** リクエストの資格情報。Bearer が先、無ければ cookie */
export function readCredentials(c: Context): { bearer: string | null; cookie: string | null; token: string | null } {
  const bearer = readBearerToken(c);
  const cookie = readCookie(c, SESSION_COOKIE);
  return { bearer, cookie, token: bearer ?? cookie };
}

export function adminAuthConfig(c: Context) {
  return resolveAdminAuthConfig(
    {
      WORKER_URL: env.WORKER_URL,
      ADMIN_ORIGIN: env.ADMIN_ORIGIN,
      ADMIN_COOKIE_SAMESITE: env.ADMIN_COOKIE_SAMESITE,
      ADMIN_ALLOW_CROSS_SITE: env.ADMIN_ALLOW_CROSS_SITE,
    },
    { requestOrigin: new URL(c.req.url).origin },
  );
}

/** セッションを張る。`lh_admin_session` と `lh_csrf` を Set-Cookie に足し、CSRF トークンを返す */
export function createSession(c: Context, apiKey: string, sameSite: AdminSameSite): string {
  const csrfToken = crypto.randomUUID();
  c.header('Set-Cookie', sessionCookie(apiKey, sameSite), { append: true });
  c.header('Set-Cookie', csrfCookie(csrfToken, sameSite), { append: true });
  return csrfToken;
}

/** セッションを消す。両方の cookie を値なし、Max-Age=0 で上書きする */
export function destroySession(c: Context, sameSite: AdminSameSite): void {
  c.header('Set-Cookie', expiredCookie(SESSION_COOKIE, sameSite), { append: true });
  c.header('Set-Cookie', expiredCookie(CSRF_COOKIE, sameSite), { append: true });
}

/** cookie のセッションからスタッフを引く。無効なら null */
export async function verifySession(c: Context): Promise<AuthenticatedStaff | null> {
  return authenticateApiToken(readCookie(c, SESSION_COOKIE));
}
