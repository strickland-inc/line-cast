import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { deleteReminderStep } from '../../../../../src/server/reminders';

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteReminderStep(c.req.param('id')!, c.req.param('stepId')!);
  return ok(c, null);
});
