// GET /api/forms/:id/submissions（回答一覧。新しい順、ページングなし）
import { defineHandler } from 'void';
import { getFormById, listFormSubmissions } from '../../../../src/server/forms';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  if (!(await getFormById(id))) return fail(c, 404, 'Form not found');
  return ok(c, await listFormSubmissions(id));
});
