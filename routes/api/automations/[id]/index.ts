// GET /api/automations/:id（直近 50 件のログつき）
// PUT /api/automations/:id（owner・admin。line_account_id は変えない）
// DELETE /api/automations/:id（owner・admin。無くても 200）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import {
  deleteAutomation,
  getAutomationById,
  listAutomationLogs,
  serializeAutomation,
  serializeAutomationLog,
  updateAutomation,
  updateAutomationBody,
} from '../../../../src/server/automations';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const row = await getAutomationById(c.req.param('id')!);
  if (!row) return fail(c, 404, 'Automation not found');
  const logs = await listAutomationLogs(row.id, 50);
  return ok(c, {
    ...serializeAutomation(row),
    logs: logs.map((l) => {
      const { automationId: _a, ...rest } = serializeAutomationLog(l);
      return rest;
    }),
  });
});

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: updateAutomationBody })(async (c, { body }) => {
    const id = c.req.param('id')!;
    await updateAutomation(id, body);
    const row = await getAutomationById(id);
    if (!row) return fail(c, 404, 'Not found');
    const { name, eventType, conditions, actions, isActive, priority, lineAccountId } = serializeAutomation(row);
    return ok(c, { id: row.id, name, eventType, conditions, actions, isActive, priority, lineAccountId });
  }),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteAutomation(c.req.param('id')!);
  return ok(c, null);
});
