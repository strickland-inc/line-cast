import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { computeDuplicatesStats } from '../../../src/server/users';

export const GET = defineHandler(async (c) => ok(c, await computeDuplicatesStats({ forceRefresh: c.req.query('refresh') === '1' })));
