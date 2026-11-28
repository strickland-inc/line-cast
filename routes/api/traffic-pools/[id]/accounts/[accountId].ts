// PUT・DELETE /api/traffic-pools/:id/accounts/:accountId。owner・admin。`:accountId` は pool_accounts.id。
// そのプールの行だけを扱い、他は 404
import { defineHandler } from 'void';
import { z } from 'zod';
import { rawPoolAccount, removePoolAccount, setPoolAccountActive } from '../../../../../src/server/acquisition';
import { requireRole } from '../../../../../src/server/auth';
import { fail, ok } from '../../../../../src/server/http';

const putBody = z.object({ isActive: z.boolean({ error: 'isActive must be a boolean' }) });

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: putBody })(async (c, { body }) => {
    const row = await setPoolAccountActive(c.req.param('id')!, c.req.param('accountId')!, body.isActive);
    if (!row) return fail(c, 404, 'Not found');
    return ok(c, rawPoolAccount(row));
  }),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  if (!(await removePoolAccount(c.req.param('id')!, c.req.param('accountId')!))) return fail(c, 404, 'Not found');
  return c.json({ success: true as const });
});
