// POST /api/admin/tag-leak-check（owner・admin）。2組のタグに同一人物が何人いるか
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { tagLeakBody, tagLeakCheck } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: tagLeakBody })(async (c, { body }) => ok(c, await tagLeakCheck(body))),
);
