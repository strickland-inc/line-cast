// GET /api/friends/:friendId/reminders
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listFriendReminders } from '../../../../src/server/reminders';

export const GET = defineHandler(async (c) => {
  const rows = await listFriendReminders(c.req.param('id')!);
  return ok(
    c,
    rows.map((r) => ({ id: r.id, friendId: r.friendId, reminderId: r.reminderId, targetDate: r.targetDate, status: r.status, createdAt: r.createdAt })),
  );
});
