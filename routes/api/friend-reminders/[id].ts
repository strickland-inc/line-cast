import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { cancelFriendReminder } from '../../../src/server/reminders';

export const DELETE = defineHandler(async (c) => {
  await cancelFriendReminder(c.req.param('id')!);
  return ok(c, null);
});
