// POST /api/forms/:id/submit（公開。LIFF の ID トークンで本人を確かめて回答を受ける。201）
// 処理と検査の順は src/server/forms/submit.ts
import { defineHandler } from 'void';
import { submitForm } from '../../../../src/server/forms';
import { ok } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = undefined;
  }
  const data = await submitForm({
    formId: c.req.param('id')!,
    authorization: c.req.header('Authorization'),
    body,
    requestOrigin: new URL(c.req.url).origin,
  });
  return ok(c, data, 201);
});
