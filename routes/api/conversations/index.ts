import { defineHandler } from 'void';
import { listConversations, readConversationListQuery } from '../../../src/server/chats';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listConversations(readConversationListQuery((name) => c.req.query(name)))));
