// PUT・DELETE /api/webhooks/outgoing/:id（owner・admin）。DELETE は無い id でも成功
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { deleteOutgoingWebhook, readJsonBody, updateOutgoingWebhook } from '../../../../src/server/webhooks';

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await updateOutgoingWebhook(c.req.param('id')!, await readJsonBody(c.req))),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteOutgoingWebhook(c.req.param('id')!);
  return ok(c, null);
});
