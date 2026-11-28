// POST /api/auth/logout。cookie を消す（認証の門の公開リストにある）。
// CSRF を見ない。自分のセッションを消すことは CSRF の的にならず、
// CSRF トークンを失った画面からでもログアウトできるようにするため。設定の食い違いがあっても断らない。
import { defineHandler } from 'void';
import { adminAuthConfig, destroySession } from '../../../src/server/auth/session';
import { ok } from '../../../src/server/http';

export const POST = defineHandler((c) => {
  destroySession(c, adminAuthConfig(c).sameSite);
  return ok(c, null);
});
