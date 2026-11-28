// GET /api/entry-routes（一覧）と POST /api/entry-routes（作成）。staff
import { defineHandler } from 'void';
import { z } from 'zod';
import { createEntryRoute, entryRouteFields, isReservedRef, listEntryRoutes, reservedRefError, serializeEntryRoute } from '../../../src/server/acquisition';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listEntryRoutes()).map(serializeEntryRoute)));

const REQUIRED = 'refCode and name are required';

const createBody = z.object({
  refCode: z.string({ error: REQUIRED }).optional(),
  name: z.string({ error: REQUIRED }).optional(),
  ...entryRouteFields,
});

export const POST = defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
  if (!body.refCode || !body.name) return fail(c, 400, REQUIRED);
  if (isReservedRef(body.refCode)) return fail(c, 400, reservedRefError(body.refCode));
  const row = await createEntryRoute({ ...body, refCode: body.refCode, name: body.name });
  return ok(c, serializeEntryRoute(row), 201);
});
