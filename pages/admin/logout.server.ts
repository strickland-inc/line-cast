// /admin/logout。POST でセッションの cookie（lh_admin_session と lh_csrf）を消し、/admin/login へ 303。
// ログイン中かどうかは問わない（CSRF トークンを失った画面からでも出られるように）。
// 選択中のアカウント（lc_account）は消さない。GET では何もせず友だち管理（/admin/friends）へ戻す。
import { defineHandler } from 'void/handler';
import type { Href } from 'void/routes';
import { ADMIN_HOME_PATH, ADMIN_LOGIN_PATH } from '../../src/server/admin-shell';
import { adminAuthConfig, destroySession } from '../../src/server/auth/session';

export const loader = defineHandler((c) => c.redirect(ADMIN_HOME_PATH as Href));

export const action = defineHandler((c) => {
  destroySession(c, adminAuthConfig(c).sameSite);
  return c.redirect(ADMIN_LOGIN_PATH as Href, 303);
});
