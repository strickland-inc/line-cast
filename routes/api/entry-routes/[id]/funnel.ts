// GET /api/entry-routes/:id/funnel。staff。応答の欄は snake_case
import { defineHandler } from 'void';
import { ENTRY_ROUTE_NOT_FOUND, getEntryRouteById, getEntryRouteFunnel } from '../../../../src/server/acquisition';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  if (!(await getEntryRouteById(id))) return fail(c, 404, ENTRY_ROUTE_NOT_FOUND);
  return ok(c, await getEntryRouteFunnel(id));
});
