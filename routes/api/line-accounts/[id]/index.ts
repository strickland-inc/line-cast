import { defineHandler } from 'void';
import {
  deleteLineAccount,
  patchLineAccount,
  patchLineAccountBody,
  putLineAccount,
  putLineAccountBody,
  requireLineAccount,
  serializeLineAccount,
  serializeLineAccountMasked,
} from '../../../../src/server/accounts';
import { currentStaff, requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  const data = currentStaff(c).role === 'staff' ? serializeLineAccount(account) : serializeLineAccountMasked(account);
  return ok(c, data);
});

export const PATCH = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: patchLineAccountBody })(async (c, { body }) =>
    ok(c, serializeLineAccount(await patchLineAccount(c.req.param('id')!, body))),
  ),
);

export const PUT = defineHandler(
  requireRole('owner'),
  defineHandler.withValidator({ body: putLineAccountBody })(async (c, { body }) =>
    ok(c, serializeLineAccountMasked(await putLineAccount(c.req.param('id')!, body))),
  ),
);

export const DELETE = defineHandler(requireRole('owner'), async (c) => {
  await deleteLineAccount(c.req.param('id')!);
  return ok(c, null);
});
