import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { getTemplateUsages } from '../../../../src/server/templates';

export const GET = defineHandler(async (c) => ok(c, await getTemplateUsages(c.req.param('id')!)));
