// GET /api/scenarios/:id（ステップつき）、PUT（owner・admin）、DELETE（owner・admin。無くても 200）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import {
  deleteScenario,
  readJsonObject,
  requireScenario,
  serializeScenario,
  serializeStep,
  updateScenarioFromBody,
} from '../../../../src/server/scenario-admin';
import { getScenarioSteps } from '../../../../src/server/scenarios';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  const scenario = await requireScenario(id);
  const steps = await getScenarioSteps(id);
  return ok(c, { ...serializeScenario(scenario), steps: steps.map(serializeStep) });
});

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const scenario = await updateScenarioFromBody(c.req.param('id')!, await readJsonObject(c.req));
  return ok(c, serializeScenario(scenario));
});

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteScenario(c.req.param('id')!);
  return ok(c, null);
});
