// PUT /api/traffic-pools/:id（振り分け先の切り替え）と DELETE（main は消せない）。owner・admin
import { defineHandler } from 'void';
import { z } from 'zod';
import { TRAFFIC_POOL_NOT_FOUND, deleteTrafficPool, serializeTrafficPool, updateTrafficPool } from '../../../../src/server/acquisition';
import { requireRole } from '../../../../src/server/auth';
import { fail, ok } from '../../../../src/server/http';

const putBody = z.object({
  name: z.string().optional(),
  activeAccountId: z.string().optional(),
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
});

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: putBody })(async (c, { body }) => {
    const pool = await updateTrafficPool(c.req.param('id')!, body);
    if (!pool) return fail(c, 404, TRAFFIC_POOL_NOT_FOUND);
    return ok(c, serializeTrafficPool(pool));
  }),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteTrafficPool(c.req.param('id')!);
  return ok(c, null);
});
