// GET /api/scenarios（一覧。?lineAccountId= でそのアカウントと全アカウント共通の行）
// POST /api/scenarios（owner・admin。作成）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import {
  createScenarioFromBody,
  listScenariosWithStepCount,
  readJsonObject,
  serializeScenario,
} from '../../../src/server/scenario-admin';

export const GET = defineHandler(async (c) => {
  const rows = await listScenariosWithStepCount(c.req.query('lineAccountId') || undefined);
  return ok(c, rows.map((row) => ({ ...serializeScenario(row), stepCount: row.stepCount })));
});

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const scenario = await createScenarioFromBody(await readJsonObject(c.req));
  return ok(c, serializeScenario(scenario), 201);
});
