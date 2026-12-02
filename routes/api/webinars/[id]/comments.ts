import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { getComments, putComments } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, await getComments(c.req.param('id')!)));

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  return ok(c, await putComments(c.req.param('id')!, body ?? {}));
});
