// POST /api/admin/content-leak-check（owner・admin）。タグの友だちのうち、その文字列を含む送信を受けた人数
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { contentLeakCheck, tagContentBody } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: tagContentBody })(async (c, { body }) => ok(c, await contentLeakCheck(body))),
);
