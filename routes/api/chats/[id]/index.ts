// GET /api/chats/:id（chats.id か friend.id。新しい 1000 件のメッセージを古い順に。行は作らない）
// PUT /api/chats/:id（担当・状態・メモ。friend.id で行が無ければ resolved で作ってから更新）
import { defineHandler } from 'void';
import { getChatDetail, updateChatBody, updateChatState } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getChatDetail(c.req.param('id')!)));

export const PUT = defineHandler.withValidator({ body: updateChatBody })(async (c, { body }) =>
  ok(c, await updateChatState(c.req.param('id')!, body)),
);
