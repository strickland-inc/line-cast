// GET /api/line-accounts/:id/follower-import。既存フォロワー取り込みの状態（account_settings の follower_import_v1）
import { defineHandler } from 'void';
import { getFollowerImportState, requireLineAccount } from '../../../../../src/server/accounts';
import { ok } from '../../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  return ok(c, await getFollowerImportState(account.id));
});
