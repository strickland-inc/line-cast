// /api/message-templates/:id。GET は全員、PUT と DELETE は owner・admin。DELETE の応答は data を持たない `{ success: true }`
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import {
  deleteMessageTemplate,
  messageTemplateBody,
  requireMessageTemplate,
  serializeMessageTemplate,
  updateMessageTemplate,
} from '../../../src/server/templates';

export const GET = defineHandler(async (c) => ok(c, serializeMessageTemplate(await requireMessageTemplate(c.req.param('id')!))));

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: messageTemplateBody })(async (c, { body }) =>
    ok(c, serializeMessageTemplate(await updateMessageTemplate(c.req.param('id')!, body))),
  ),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteMessageTemplate(c.req.param('id')!);
  return c.json({ success: true as const });
});
