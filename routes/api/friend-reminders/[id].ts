// DELETE /api/friend-reminders/:id（行は消さず status='cancelled' にする。無くても 200。友だち1人の取り消しなので全員）
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { cancelFriendReminder } from '../../../src/server/reminders';

export const DELETE = defineHandler(async (c) => {
  await cancelFriendReminder(c.req.param('id')!);
  return ok(c, null);
});
