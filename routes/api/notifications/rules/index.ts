// GET /api/notifications/rules（`?lineAccountId=`）、POST /api/notifications/rules（作成）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { createNotificationRule, listNotificationRules, ruleBody } from '../../../../src/server/notifications';

export const GET = defineHandler(async (c) => ok(c, await listNotificationRules(c.req.query('lineAccountId') || undefined)));

export const POST = defineHandler.withValidator({ body: ruleBody })(async (c, { body }) =>
  ok(c, await createNotificationRule(body), 201),
);
