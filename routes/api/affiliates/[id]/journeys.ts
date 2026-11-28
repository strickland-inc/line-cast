// GET /api/affiliates/:id/journeys（limit 既定 50・上限 200、カーソル beforeAt・beforeId。nextCursor は data の外）
import { defineHandler } from 'void';
import { getAffiliateById, getAffiliateJourneys } from '../../../../src/server/affiliates';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  if (!(await getAffiliateById(id))) return fail(c, 404, 'Affiliate not found');
  const limit = Number.parseInt(c.req.query('limit') ?? '', 10);
  const page = await getAffiliateJourneys(id, {
    limit: Number.isFinite(limit) ? limit : undefined,
    beforeAt: c.req.query('beforeAt') || undefined,
    beforeId: c.req.query('beforeId') || undefined,
  });
  return ok(c, page.items, 200, { nextCursor: page.nextCursor });
});
