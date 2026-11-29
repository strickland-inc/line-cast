// /admin/login。API キーで管理画面の cookie セッションを張る（`POST /api/auth/login` と同じ意味）。
// 成功: lh_admin_session（HttpOnly）と lh_csrf を出し、`next`（/admin の下だけ）か友だち管理（/admin/friends）へ 303。
// 失敗: キーが空か違えば欄の誤り、cookie が届かない設定なら 500 でその文。ログイン中に開いたら転送する。
import { HTTPException } from 'hono/http-exception';
import { defineHead, type InferProps } from 'void';
import { defineHandler, ValidationError } from 'void/handler';
import type { Href } from 'void/routes';
import { z } from 'zod';
import { currentAdminStaff, safeAdminReturnTo } from '../../src/server/admin-shell';
import { adminAuthConfig, authenticateApiToken, createSession } from '../../src/server/auth/session';

export const head = defineHead(() => ({ title: 'ログイン' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const next = safeAdminReturnTo(c.req.query('next'));
  if (await currentAdminStaff(c)) return c.redirect(next as Href);
  return { next };
});

const MSG_EMPTY = 'API キーを入力してください。';
const MSG_WRONG = 'API キーが正しくありません。確かめて、もう一度入力してください。';
/** 欄の名前で結んだ誤りの文。欄名は loginBody のキーと同じ */
function fieldErrors(message: string): Record<string, string> {
  return Object.fromEntries([['apiKey', message]]);
}

const loginBody = z.object({
  apiKey: z.string().optional(),
  next: z.string().optional(),
});

export const action = defineHandler.withValidator({ body: loginBody })(async (c, { body }) => {
  const config = adminAuthConfig(c);
  // 届かない cookie を黙って出さない。照合より前に断る
  if (config.misconfigured) {
    console.error('[admin-auth] refused login — misconfigured topology:', config.misconfigured);
    throw new HTTPException(500, { message: config.misconfigured });
  }
  const apiKey = (body.apiKey ?? '').trim();
  if (!apiKey) throw new ValidationError(fieldErrors(MSG_EMPTY));
  const staff = await authenticateApiToken(apiKey);
  if (!staff) throw new ValidationError(fieldErrors(MSG_WRONG));

  createSession(c, apiKey, config.sameSite);
  return c.redirect(safeAdminReturnTo(body.next) as Href, 303);
});
