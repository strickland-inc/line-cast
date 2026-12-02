import { defineHandler } from 'void';
import { listFriends, readFriendListQuery } from '../../../src/server/crm';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listFriends(readFriendListQuery(new URL(c.req.url)))));
