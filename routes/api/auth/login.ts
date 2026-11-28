// POST /api/auth/login。API キーで管理画面の cookie セッションを張る（認証の門の公開リストにある）。
// 成功は `{ success: true, data: { id, name, role }, csrfToken }`。csrfToken を本文にも返すのは、
// クロスサイトの管理画面が API 側の cookie を読めないため。
import { defineHandler } from 'void';
import { adminAuthConfig, authenticateApiToken, createSession } from '../../../src/server/auth/session';
import { fail, ok } from '../../../src/server/http';

export const POST = defineHandler(async (c) => {
  const config = adminAuthConfig(c);
  // 届かない cookie を黙って出さない。照合より前に断る
  if (config.misconfigured) {
    console.error('[admin-auth] refused login — misconfigured topology:', config.misconfigured);
    return fail(c, 500, config.misconfigured);
  }

  const body = (await c.req.json().catch(() => ({}))) as { apiKey?: unknown } | null;
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
  const staff = await authenticateApiToken(apiKey || null);
  if (!staff) return fail(c, 401, 'Unauthorized');

  const csrfToken = createSession(c, apiKey, config.sameSite);
  return ok(c, staff, 200, { csrfToken });
});
