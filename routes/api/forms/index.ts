import { defineHandler } from 'void';
import { createForm, createFormBody, defaultLiffId, listFormsWithStats, serializeForm } from '../../../src/server/forms';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const [items, liffId] = await Promise.all([listFormsWithStats(), defaultLiffId()]);
  return ok(
    c,
    items.map((item) => serializeForm(item.row, { lastSubmittedAt: item.lastSubmittedAt, usedByAccounts: item.usedByAccounts, liffId })),
  );
});

export const POST = defineHandler.withValidator({ body: createFormBody })(async (c, { body }) => {
  const form = await createForm(body);
  return ok(c, serializeForm(form, { liffId: await defaultLiffId() }), 201);
});
