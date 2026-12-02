import { defineHandler } from 'void';
import { getChatDetail, updateChatBody, updateChatState } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getChatDetail(c.req.param('id')!)));

export const PUT = defineHandler.withValidator({ body: updateChatBody })(async (c, { body }) =>
  ok(c, await updateChatState(c.req.param('id')!, body)),
);
