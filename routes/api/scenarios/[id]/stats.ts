// GET /api/scenarios/:id/stats（到達率）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { scenarioStats } from '../../../../src/server/scenario-admin';

export const GET = defineHandler(async (c) => ok(c, await scenarioStats(c.req.param('id')!)));
