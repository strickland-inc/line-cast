import { defineHandler } from 'void';
import { getFollowerImportState, requireLineAccount } from '../../../../../src/server/accounts';
import { ok } from '../../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  return ok(c, await getFollowerImportState(account.id));
});
