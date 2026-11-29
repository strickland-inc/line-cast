// /admin/select-account。枠の LINE アカウント切り替えの送信先（accountId、returnTo）。
// 有効なアカウントだけを cookie lc_account に入れ、returnTo（/admin の下だけ）へ 303。無いか停止中なら 400。
// GET では何もせず友だち管理（/admin/friends）へ戻す。
import { HTTPException } from 'hono/http-exception';
import { defineHandler } from 'void/handler';
import type { Href } from 'void/routes';
import { z } from 'zod';
import { ADMIN_HOME_PATH, safeAdminReturnTo, selectedAccountCookie } from '../../src/server/admin-shell';
import { findLineAccount } from '../../src/server/accounts';
import { requirePageStaff } from '../../src/server/auth/page';

export const loader = defineHandler((c) => c.redirect(ADMIN_HOME_PATH as Href));

const body = z.object({
  accountId: z.string({ error: 'accountId is required' }).trim().min(1, { error: 'accountId is required' }),
  returnTo: z.string().optional(),
});

export const action = defineHandler.withValidator({ body })(async (c, { body }) => {
  await requirePageStaff(c);
  const account = await findLineAccount(body.accountId);
  if (!account || !account.isActive) {
    throw new HTTPException(400, { message: 'LINE アカウントが見つからないか、停止中です。' });
  }
  c.header('Set-Cookie', selectedAccountCookie(account.id), { append: true });
  return c.redirect(safeAdminReturnTo(body.returnTo) as Href, 303);
});
