import { defineHandler } from 'void';
import { getFriendDetail } from '../../../../src/server/crm';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getFriendDetail(c.req.param('id')!)));
