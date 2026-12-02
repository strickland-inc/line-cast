import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { getWebinarAnalytics, requireWebinar } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, await getWebinarAnalytics(await requireWebinar(c.req.param('id')!))));
