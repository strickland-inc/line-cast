// GET /api/webinars/:id/analytics（予約・視聴・CTA・フォームの集計）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { getWebinarAnalytics, requireWebinar } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, await getWebinarAnalytics(await requireWebinar(c.req.param('id')!))));
