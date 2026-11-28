// POST /api/reminders/:id/steps（ステップを足す。owner・admin）
import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { addReminderStep, readJsonObject } from '../../../../../src/server/reminders';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const step = await addReminderStep(c.req.param('id')!, await readJsonObject(c.req));
  return ok(
    c,
    { id: step.id, reminderId: step.reminderId, offsetMinutes: step.offsetMinutes, messageType: step.messageType, createdAt: step.createdAt },
    201,
  );
});
