import { defineHandler } from 'void';
import { deleteConnection } from '../../../../src/server/calendar';
import { ok } from '../../../../src/server/http';

export const DELETE = defineHandler(async (c) => {
  await deleteConnection(c.req.param('id')!);
  return ok(c, null);
});
