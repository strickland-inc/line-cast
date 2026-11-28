// PUT /api/operators/:id（送った項目だけ更新。無ければ 404）、DELETE /api/operators/:id（無くても成功）
import { defineHandler } from 'void';
import { deleteOperator, updateOperator, updateOperatorBody } from '../../../src/server/chats';
import { fail, ok } from '../../../src/server/http';

export const PUT = defineHandler.withValidator({ body: updateOperatorBody })(async (c, { body }) => {
  const row = await updateOperator(c.req.param('id')!, body);
  if (!row) return fail(c, 404, 'Not found');
  return ok(c, { id: row.id, name: row.name, email: row.email, role: row.role, isActive: Boolean(row.isActive) });
});

export const DELETE = defineHandler(async (c) => {
  await deleteOperator(c.req.param('id')!);
  return ok(c, null);
});
