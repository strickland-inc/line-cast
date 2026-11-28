// POST /api/scenarios/:id/steps（owner・admin。ステップを足す）
import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { addStepFromBody, readJsonObject, serializeStep } from '../../../../../src/server/scenario-admin';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const step = await addStepFromBody(c.req.param('id')!, await readJsonObject(c.req));
  return ok(c, serializeStep(step), 201);
});
