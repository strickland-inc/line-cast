import { defineHandler } from 'void';
import { previewCount } from '../../../../src/server/broadcasts';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await previewCount(c.req.param('id')!)));
