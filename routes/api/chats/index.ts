// GET /api/chats（メッセージの履歴か chats の行がある友だち。配列だけを返し、カーソルは beforeAt・beforeId）
// POST /api/chats（1 友だち 1 行。既存があればそれを返す）
import { defineHandler } from 'void';
import { createChatBody, createChatForFriend, listChats, readChatListLimit } from '../../../src/server/chats';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const unanswered = c.req.query('unansweredOnly');
  const data = await listChats({
    status: c.req.query('status') || undefined,
    operatorId: c.req.query('operatorId') || undefined,
    lineAccountId: c.req.query('lineAccountId') || undefined,
    unansweredOnly: unanswered === 'true' || unanswered === '1',
    limit: readChatListLimit(c.req.query('limit')),
    beforeAt: c.req.query('beforeAt') || undefined,
    beforeId: c.req.query('beforeId') || undefined,
  });
  return ok(c, data);
});

export const POST = defineHandler.withValidator({ body: createChatBody })(async (c, { body }) => {
  const chat = await createChatForFriend(body);
  return ok(c, { id: chat.id, friendId: chat.friendId, status: chat.status }, 201);
});
