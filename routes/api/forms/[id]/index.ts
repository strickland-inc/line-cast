// /api/forms/:id
// GET: 任意認証。staff なら管理用の全項目、無ければ LIFF 用の公開形（webhook は origin だけ）
// PUT: 送られた項目だけを更新。DELETE: ウェビナーの CTA ごと消す
import { defineHandler } from 'void';
import { optionalStaff } from '../../../../src/server/auth';
import {
  consultationWebinarSlugForForm,
  defaultLiffId,
  deleteForm,
  getFormById,
  serializeForm,
  serializePublicForm,
  updateForm,
  updateFormBody,
} from '../../../../src/server/forms';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  const form = await getFormById(id);
  if (!form) return fail(c, 404, 'Form not found');
  if (optionalStaff(c)) return ok(c, serializeForm(form, { liffId: await defaultLiffId() }));
  return ok(c, serializePublicForm(form, await consultationWebinarSlugForForm(id)));
});

export const PUT = defineHandler.withValidator({ body: updateFormBody })(async (c, { body }) => {
  const updated = await updateForm(c.req.param('id')!, body);
  if (!updated) return fail(c, 404, 'Form not found');
  return ok(c, serializeForm(updated, { liffId: await defaultLiffId() }));
});

export const DELETE = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  if (!(await getFormById(id))) return fail(c, 404, 'Form not found');
  await deleteForm(id);
  return ok(c, null);
});
