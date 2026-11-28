// DELETE /api/rich-menus/:id。LINE のメニューを消す（グループの管理下かは見ない）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { asRichMenuFailure, deleteLineRichMenu } from '../../../../src/server/richmenus';

export const DELETE = defineHandler(async (c) => {
  await asRichMenuFailure('Failed to delete rich menu', () => deleteLineRichMenu(c.req.query('accountId'), c.req.param('id')!));
  return ok(c, null);
});
