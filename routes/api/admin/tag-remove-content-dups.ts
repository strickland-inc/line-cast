// POST /api/admin/tag-remove-content-dups（owner・admin）。その文字列を受け取った人物をタグから外す
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { removeContentDupsFromTag, tagContentBody } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: tagContentBody })(async (c, { body }) => ok(c, await removeContentDupsFromTag(body))),
);
