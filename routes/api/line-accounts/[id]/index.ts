// /api/line-accounts/:id
// GET: 役割が staff なら秘密なし、owner と admin には秘密を `****末尾4字` に伏せて足す
// PATCH（owner・admin）: メタ情報と Login・LIFF・OGP。PUT（owner）: トークンと secret の差し替えを含む部分更新
// DELETE（owner）: 参照が残っていれば 409（src/server/accounts/line-accounts.ts の deleteLineAccount）
import { defineHandler } from 'void';
import {
  deleteLineAccount,
  patchLineAccount,
  patchLineAccountBody,
  putLineAccount,
  putLineAccountBody,
  requireLineAccount,
  serializeLineAccount,
  serializeLineAccountMasked,
} from '../../../../src/server/accounts';
import { currentStaff, requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  const data = currentStaff(c).role === 'staff' ? serializeLineAccount(account) : serializeLineAccountMasked(account);
  return ok(c, data);
});

export const PATCH = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: patchLineAccountBody })(async (c, { body }) =>
    ok(c, serializeLineAccount(await patchLineAccount(c.req.param('id')!, body))),
  ),
);

export const PUT = defineHandler(
  requireRole('owner'),
  defineHandler.withValidator({ body: putLineAccountBody })(async (c, { body }) =>
    // 秘密に触らない更新でも保存済みの値を返すことになるので、伏せた形で返す
    ok(c, serializeLineAccountMasked(await putLineAccount(c.req.param('id')!, body))),
  ),
);

export const DELETE = defineHandler(requireRole('owner'), async (c) => {
  await deleteLineAccount(c.req.param('id')!);
  return ok(c, null);
});
