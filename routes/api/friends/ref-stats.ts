import { defineHandler } from 'void';
import { refStats } from '../../../src/server/crm';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await refStats(c.req.query('lineAccountId') || undefined)));
