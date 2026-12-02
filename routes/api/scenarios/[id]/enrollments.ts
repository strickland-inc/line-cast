import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listEnrollments } from '../../../../src/server/scenario-admin';

export const GET = defineHandler(async (c) =>
  ok(c, await listEnrollments(c.req.param('id')!, c.req.query('status'), c.req.query('limit'))),
);
