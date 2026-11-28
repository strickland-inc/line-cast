// GET /api/conversations（人の返信を待っている会話。最後の受信が古い順。MCP の list_conversations）
// 失敗は例外の文を返さず、middleware/02 が 500 `Internal server error` にする（例外の文を利用者に返さない）
import { defineHandler } from 'void';
import { listConversations, readConversationListQuery } from '../../../src/server/chats';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listConversations(readConversationListQuery((name) => c.req.query(name)))));
