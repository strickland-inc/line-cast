// /api/users/:id（owner・admin）。GET は1件、PUT は送った項目だけ更新、DELETE は存在しなくても成功
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { deleteUser, requireUser, serializeUser, updateUser, userBody } from '../../../src/server/users';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, serializeUser(await requireUser(c.req.param('id')!))),
);

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: userBody })(async (c, { body }) =>
    ok(c, serializeUser(await updateUser(c.req.param('id')!, body))),
  ),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteUser(c.req.param('id')!);
  return ok(c, null);
});
