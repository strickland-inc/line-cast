// 管理画面のページ（pages/admin/*）の認証。/api の門（guard.ts）はページを通すので、
// ページの loader と action はここを呼ぶ。ページの action は Void が同一 origin 以外を 403 で断るので、
// CSRF トークンの照合は要らない。
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Href } from 'void/routes';
import { readCredentials, authenticateApiToken } from './session';
import type { AuthenticatedStaff, Role } from './types';

export const ADMIN_LOGIN_PATH = '/admin/login';

/**
 * ログイン中のスタッフを返す。cookie `lh_admin_session`（か Bearer）が無いか無効なら `/admin/login` へ 302。
 * 役割を渡すと、合わないときは 403 を投げる（ページの `_error` が表示する）。
 */
export async function requirePageStaff(c: Context, ...roles: Role[]): Promise<AuthenticatedStaff> {
  const existing = c.get('staff') as AuthenticatedStaff | undefined;
  const staff = existing ?? (await authenticateApiToken(readCredentials(c).token));
  if (!staff) {
    // 変更系のあとの転送は 303 にして、次のリクエストを GET にする
    const status = c.req.method === 'GET' || c.req.method === 'HEAD' ? 302 : 303;
    throw new HTTPException(status, { res: c.redirect(ADMIN_LOGIN_PATH as Href, status) });
  }
  c.set('staff', staff);
  if (roles.length > 0 && !roles.includes(staff.role)) {
    throw new HTTPException(403, { message: `この操作には${roles[0]}権限が必要です` });
  }
  return staff;
}
