import { defineHandler } from 'void';
import { sendChatBody, sendChatMessage } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const POST = defineHandler.withValidator({ body: sendChatBody })(async (c, { body }) =>
  ok(c, await sendChatMessage(c.req.param('id')!, body, new URL(c.req.url).origin)),
);
