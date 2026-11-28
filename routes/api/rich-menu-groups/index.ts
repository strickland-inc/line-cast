// GET /api/rich-menu-groups（アカウントのグループ一覧、サムネつき）と POST（下書きで作成。200 で返す）
import { defineHandler } from 'void';
import { fail, ok } from '../../../src/server/http';
import { createGroupFromBody, listGroups, readJsonBody } from '../../../src/server/richmenus';

export const GET = defineHandler(async (c) => {
  const accountId = c.req.query('accountId');
  if (!accountId) return fail(c, 400, 'accountId query param required');
  return ok(c, await listGroups(accountId));
});

export const POST = defineHandler(async (c) => ok(c, await createGroupFromBody(await readJsonBody(c.req))));
