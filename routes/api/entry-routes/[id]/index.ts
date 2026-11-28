// GET・PATCH・DELETE /api/entry-routes/:id。staff
import { defineHandler } from 'void';
import { z } from 'zod';
import {
  ENTRY_ROUTE_NOT_FOUND,
  deleteEntryRoute,
  entryRouteFields,
  getEntryRouteById,
  isReservedRef,
  reservedRefError,
  serializeEntryRoute,
  updateEntryRoute,
} from '../../../../src/server/acquisition';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const row = await getEntryRouteById(c.req.param('id')!);
  if (!row) return fail(c, 404, ENTRY_ROUTE_NOT_FOUND);
  return ok(c, serializeEntryRoute(row));
});

const patchBody = z.object({ refCode: z.string().optional(), name: z.string().optional(), ...entryRouteFields });

export const PATCH = defineHandler.withValidator({ body: patchBody })(async (c, { body }) => {
  if (body.refCode && isReservedRef(body.refCode)) return fail(c, 400, reservedRefError(body.refCode));
  const row = await updateEntryRoute(c.req.param('id')!, body);
  if (!row) return fail(c, 404, ENTRY_ROUTE_NOT_FOUND);
  return ok(c, serializeEntryRoute(row));
});

// 存在しない id でも 200
export const DELETE = defineHandler(async (c) => {
  await deleteEntryRoute(c.req.param('id')!);
  return c.json({ success: true as const });
});
