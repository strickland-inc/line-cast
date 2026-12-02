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
