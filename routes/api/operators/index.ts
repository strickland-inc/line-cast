// GET /api/operators（一覧、新しい順）、POST /api/operators（作成）
import { defineHandler } from 'void';
import { createOperator, createOperatorBody, listOperators, serializeOperator } from '../../../src/server/chats';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listOperators()).map(serializeOperator)));

export const POST = defineHandler.withValidator({ body: createOperatorBody })(async (c, { body }) => {
  const row = await createOperator(body);
  return ok(c, { id: row.id, name: row.name, email: row.email, role: row.role }, 201);
});
