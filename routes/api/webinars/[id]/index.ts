// GET /api/webinars/:id、PUT（owner・admin。部分更新）、DELETE（owner・admin）。
// DELETE も作成・更新と同じく owner・admin だけ
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { deleteWebinar, requireWebinar, serializeWebinar, updateWebinar } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, serializeWebinar(await requireWebinar(c.req.param('id')!))));

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  return ok(c, serializeWebinar(await updateWebinar(c.req.param('id')!, body ?? {})));
});

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteWebinar(c.req.param('id')!);
  return ok(c, null);
});
