// POST /api/chats/:id/send（オペレーターからの送信。送った本文を messages_log に manual で残し、チャットを in_progress にする）
import { defineHandler } from 'void';
import { sendChatBody, sendChatMessage } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const POST = defineHandler.withValidator({ body: sendChatBody })(async (c, { body }) =>
  ok(c, await sendChatMessage(c.req.param('id')!, body, new URL(c.req.url).origin)),
);
