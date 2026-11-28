// POST /api/reminders/:id/enroll/:friendId（基準日つきで登録。配信は cron。友だち1人の登録なので全員）
import { defineHandler } from 'void';
import { ok } from '../../../../../src/server/http';
import { enrollFriendInReminder, readJsonObject } from '../../../../../src/server/reminders';

export const POST = defineHandler(async (c) => {
  const row = await enrollFriendInReminder(c.req.param('id')!, c.req.param('friendId')!, await readJsonObject(c.req));
  return ok(c, { id: row.id, friendId: row.friendId, reminderId: row.reminderId, targetDate: row.targetDate, status: row.status }, 201);
});
