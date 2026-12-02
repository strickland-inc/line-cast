import { defineHandler } from 'void';
import { deleteConversionPoint } from '../../../../src/server/conversions';
import { ok } from '../../../../src/server/http';

export const DELETE = defineHandler(async (c) => {
  await deleteConversionPoint(c.req.param('id')!);
  return ok(c, null);
});
