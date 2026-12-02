import { defineHandler } from 'void';
import { ok } from '../../../../../src/server/http';
import { detachTagFromStaff } from '../../../../../src/server/tags';

export const DELETE = defineHandler(async (c) => {
  await detachTagFromStaff(c.req.param('id')!, c.req.param('tagId')!);
  return ok(c, null);
});
