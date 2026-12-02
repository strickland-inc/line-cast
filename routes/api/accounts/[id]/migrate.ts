import { defineHandler } from 'void';
import { z } from 'zod';
import { requireRole } from '../../../../src/server/auth/roles';
import { ok } from '../../../../src/server/http';
import { migrateAccount } from '../../../../src/server/platform/health';

const body = z.object({
  toAccountId: z.string({ error: 'toAccountId is required' }).min(1, { error: 'toAccountId is required' }),
});

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body })(async (c, { body }) => {
    const migration = await migrateAccount(c.req.param('id')!, body.toAccountId);
    return ok(c, migration, 201);
  }),
);
