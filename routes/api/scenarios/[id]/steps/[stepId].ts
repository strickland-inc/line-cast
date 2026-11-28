// PUT・DELETE /api/scenarios/:id/steps/:stepId（owner・admin）。どちらも :id のシナリオのステップだけを扱う
import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { deleteStep, readJsonObject, serializeStep, updateStepFromBody } from '../../../../../src/server/scenario-admin';

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const step = await updateStepFromBody(c.req.param('id')!, c.req.param('stepId')!, await readJsonObject(c.req));
  return ok(c, serializeStep(step));
});

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteStep(c.req.param('id')!, c.req.param('stepId')!);
  return ok(c, null);
});
