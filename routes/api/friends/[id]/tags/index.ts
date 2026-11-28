// POST /api/friends/:id/tags（手でのタグ付与。付いていても毎回 tag_change を発火する。役割は全員）
import { defineHandler } from 'void';
import { z } from 'zod';
import { ok } from '../../../../../src/server/http';
import { attachTagFromStaff } from '../../../../../src/server/tags';

const body = z.object(
  { tagId: z.string({ error: 'tagId is required' }).min(1, { error: 'tagId is required' }) },
  { error: 'tagId is required' },
);

export const POST = defineHandler.withValidator({ body })(async (c, { body }) => {
  await attachTagFromStaff(c.req.param('id')!, body.tagId);
  return ok(c, null, 201);
});
