import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { deleteTemplate, getTemplateDetail, templateBody, updateTemplate } from '../../../src/server/templates';

export const GET = defineHandler(async (c) => ok(c, await getTemplateDetail(c.req.param('id')!)));

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: templateBody })(async (c, { body }) => ok(c, await updateTemplate(c.req.param('id')!, body))),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const result = await deleteTemplate(c.req.param('id')!);
  if (!result.deleted) return c.json({ success: false as const, error: result.error, usedBy: result.usedBy }, 409);
  return ok(c, null);
});
