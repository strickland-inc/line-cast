// GET /api/scenarios/:id/preview?startAt=（配信予定の時刻表。揺らぎなし）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { previewScenario } from '../../../../src/server/scenario-admin';

export const GET = defineHandler(async (c) => ok(c, await previewScenario(c.req.param('id')!, c.req.query('startAt') || undefined)));
