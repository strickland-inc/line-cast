import { defineHandler } from 'void';
import { countFriends } from '../../../src/server/crm';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, { count: await countFriends(c.req.query('lineAccountId') || undefined) }));
