// GET /api/conversations/:friendId（1人とのやり取り。limit は既定 50・上限 200、before で前を辿る）
import { defineHandler } from 'void';
import { getConversation } from '../../../src/server/chats';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const limit = Math.min(Number(c.req.query('limit') ?? '50'), 200);
  return ok(c, await getConversation(c.req.param('friendId')!, { limit, before: c.req.query('before') || null }));
});
