// GET /api/templates（`?category=`、使用数つき。全員）、POST /api/templates（作成。owner・admin）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { createTemplate, listTemplatesWithUsage, templateBody } from '../../../src/server/templates';

export const GET = defineHandler(async (c) => ok(c, await listTemplatesWithUsage(c.req.query('category') || undefined)));

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: templateBody })(async (c, { body }) => ok(c, await createTemplate(body), 201)),
);
