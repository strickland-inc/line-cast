// GET /api/traffic-pools（一覧、staff）と POST /api/traffic-pools（作成、owner・admin）
import { defineHandler } from 'void';
import { z } from 'zod';
import { createTrafficPool, listTrafficPools, serializeTrafficPool } from '../../../src/server/acquisition';
import { requireRole } from '../../../src/server/auth';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listTrafficPools()).map(serializeTrafficPool)));

const REQUIRED = 'slug, name, and activeAccountId are required';
const createBody = z.object({
  slug: z.string({ error: REQUIRED }).optional(),
  name: z.string({ error: REQUIRED }).optional(),
  activeAccountId: z.string({ error: REQUIRED }).optional(),
});

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
    if (!body.slug || !body.name || !body.activeAccountId) return fail(c, 400, REQUIRED);
    const pool = await createTrafficPool({ slug: body.slug, name: body.name, activeAccountId: body.activeAccountId });
    return ok(c, serializeTrafficPool(pool), 201);
  }),
);
