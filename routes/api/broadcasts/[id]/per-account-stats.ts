import { defineHandler } from 'void';
import { perAccountStats } from '../../../../src/server/broadcasts';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await perAccountStats(c.req.param('id')!)));
