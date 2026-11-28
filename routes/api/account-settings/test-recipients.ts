// GET・PUT /api/account-settings/test-recipients。テスト送信先の友だち（account_settings の test_recipients）
import { defineHandler } from 'void';
import {
  listTestRecipients,
  saveTestRecipients,
  testRecipientsBody,
  testRecipientsQuery,
} from '../../../src/server/accounts';
import { ok } from '../../../src/server/http';

export const GET = defineHandler.withValidator({ query: testRecipientsQuery })(async (c, { query }) =>
  ok(c, await listTestRecipients(query.accountId)),
);

export const PUT = defineHandler.withValidator({ body: testRecipientsBody })(async (c, { body }) => {
  await saveTestRecipients(body.accountId, body.friendIds);
  return c.json({ success: true as const });
});
