// PUT・DELETE /api/webhooks/incoming/:id（owner・admin）。DELETE は無い id でも成功
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { deleteIncomingWebhook, readJsonBody, updateIncomingWebhook } from '../../../../src/server/webhooks';

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await updateIncomingWebhook(c.req.param('id')!, await readJsonBody(c.req))),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteIncomingWebhook(c.req.param('id')!);
  return ok(c, null);
});
