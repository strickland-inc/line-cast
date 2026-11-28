// GET /api/friends/:id/messages（新しい 200 件を古い順に、test 配信を除く）
// POST /api/friends/:id/messages（1対1の push。messages_log に manual で残す）
import { defineHandler } from 'void';
import { sendFailure } from '../../../../src/server/chats';
import { listFriendMessages, sendFriendMessage, sendFriendMessageBody } from '../../../../src/server/crm';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listFriendMessages(c.req.param('id')!)));

export const POST = defineHandler.withValidator({ body: sendFriendMessageBody })(async (c, { body }) => {
  try {
    return ok(c, await sendFriendMessage(c.req.param('id')!, body, new URL(c.req.url).origin));
  } catch (error) {
    return sendFailure(c, error);
  }
});
