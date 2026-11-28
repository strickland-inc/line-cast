// GET /api/tags（`?withCounts=1` で friendCount を付ける）、POST /api/tags（作成。名前の重複は 409）
import { defineHandler } from 'void';
import { createAdminTag, createTagBody, listAdminTags } from '../../../src/server/crm/tag-admin';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listAdminTags(c.req.query('withCounts') === '1')));

export const POST = defineHandler.withValidator({ body: createTagBody })(async (c, { body }) =>
  ok(c, await createAdminTag(body), 201),
);
