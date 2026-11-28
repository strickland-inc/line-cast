// POST /api/scenarios/:id/steps/reorder（owner・admin）。応答は data の無い { success: true }
import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { readJsonObject, reorderSteps } from '../../../../../src/server/scenario-admin';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await reorderSteps(c.req.param('id')!, await readJsonObject(c.req));
  return c.json({ success: true as const });
});
