// DELETE /api/tags/:id（owner・admin）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { deleteAdminTag } from '../../../src/server/crm/tag-admin';
import { ok } from '../../../src/server/http';

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteAdminTag(c.req.param('id')!);
  return ok(c, null);
});
