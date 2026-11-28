// GET /api/scenarios/:id/enrollments?status=&limit=（登録者1人ずつの状態。limit は既定 100、1〜500）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listEnrollments } from '../../../../src/server/scenario-admin';

export const GET = defineHandler(async (c) =>
  ok(c, await listEnrollments(c.req.param('id')!, c.req.query('status'), c.req.query('limit'))),
);
