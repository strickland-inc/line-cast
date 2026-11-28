// GET /api/reminders/:id（ステップつき）、PUT（name・description・isActive。owner・admin）、DELETE（owner・admin。無くても 200）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { fail, ok } from '../../../../src/server/http';
import {
  deleteReminder,
  getReminder,
  getReminderSteps,
  readJsonObject,
  serializeReminder,
  serializeReminderStep,
  updateReminder,
} from '../../../../src/server/reminders';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  const reminder = await getReminder(id);
  if (!reminder) return fail(c, 404, 'Reminder not found');
  const steps = await getReminderSteps(id);
  return ok(c, { ...serializeReminder(reminder), steps: steps.map(serializeReminderStep) });
});

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const updated = await updateReminder(c.req.param('id')!, await readJsonObject(c.req));
  if (!updated) return fail(c, 404, 'Not found');
  return ok(c, { id: updated.id, name: updated.name, isActive: Boolean(updated.isActive) });
});

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteReminder(c.req.param('id')!);
  return ok(c, null);
});
