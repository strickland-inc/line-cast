// POST /api/admin/broadcast-coverage（owner・admin）。アカウント別・人物別の到達状況
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { broadcastCoverage, tagContentBody } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: tagContentBody })(async (c, { body }) => ok(c, await broadcastCoverage(body))),
);
