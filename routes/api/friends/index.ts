// GET /api/friends（一覧。`{ items, total, page, limit, hasNextPage }`。MCP と SDK が呼ぶ）
import { defineHandler } from 'void';
import { listFriends, readFriendListQuery } from '../../../src/server/crm';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listFriends(readFriendListQuery(new URL(c.req.url)))));
