import { defineHandler } from 'void';
import { deleteExternalMenu } from '../../../../../src/server/richmenus';

export const DELETE = defineHandler(async (c) => {
  await deleteExternalMenu(c.req.query('accountId'), c.req.param('richMenuId'));
  return c.json({ success: true as const });
});
