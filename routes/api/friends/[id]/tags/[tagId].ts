// DELETE /api/friends/:id/tags/:tagId（タグを外し、tag_change（remove）を発火する。役割は全員）
import { defineHandler } from 'void';
import { ok } from '../../../../../src/server/http';
import { detachTagFromStaff } from '../../../../../src/server/tags';

export const DELETE = defineHandler(async (c) => {
  await detachTagFromStaff(c.req.param('id')!, c.req.param('tagId')!);
  return ok(c, null);
});
