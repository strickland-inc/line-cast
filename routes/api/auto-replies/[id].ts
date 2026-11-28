// GET /api/auto-replies/:id（全員）、PUT・DELETE（owner・admin）。無ければ 404 `Auto-reply not found`
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { deleteAutoReply, getAutoReply, updateAutoReply, updateAutoReplyBody } from '../../../src/server/autoreplies';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getAutoReply(c.req.param('id')!)));

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: updateAutoReplyBody })(async (c, { body }) =>
    ok(c, await updateAutoReply(c.req.param('id')!, body)),
  ),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteAutoReply(c.req.param('id')!);
  return ok(c, null);
});
