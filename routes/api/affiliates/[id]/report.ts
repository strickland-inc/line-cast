// GET /api/affiliates/:id/report（v2。query startDate・endDate）
import { defineHandler } from 'void';
import { getAffiliateReportV2 } from '../../../../src/server/affiliates';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const report = await getAffiliateReportV2(c.req.param('id')!, {
    startDate: c.req.query('startDate') || undefined,
    endDate: c.req.query('endDate') || undefined,
  });
  return report ? ok(c, report) : fail(c, 404, 'Affiliate not found');
});
