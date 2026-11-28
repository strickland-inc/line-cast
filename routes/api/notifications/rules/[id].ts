// /api/notifications/rules/:id。DELETE は存在しなくても成功
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import {
  deleteNotificationRule,
  getNotificationRule,
  ruleBody,
  updateNotificationRule,
} from '../../../../src/server/notifications';

export const GET = defineHandler(async (c) => ok(c, await getNotificationRule(c.req.param('id')!)));

export const PUT = defineHandler.withValidator({ body: ruleBody })(async (c, { body }) =>
  ok(c, await updateNotificationRule(c.req.param('id')!, body)),
);

export const DELETE = defineHandler(async (c) => {
  await deleteNotificationRule(c.req.param('id')!);
  return ok(c, null);
});
