// GET /api/affiliates/:id/links（ここだけ snake_case の行に offer_name を足して返す）
import { defineHandler } from 'void';
import { getAffiliateById, listAffiliateLinkRowsWithOfferName } from '../../../../src/server/affiliates';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  if (!(await getAffiliateById(id))) return fail(c, 404, 'Affiliate not found');
  return ok(c, await listAffiliateLinkRowsWithOfferName(id));
});
