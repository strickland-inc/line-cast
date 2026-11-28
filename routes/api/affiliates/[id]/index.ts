// GET・PUT・DELETE /api/affiliates/:id（DELETE は無い id でも 200）
import { defineHandler } from 'void';
import {
  deleteAffiliate,
  getAffiliateById,
  serializeAffiliate,
  updateAffiliate,
  updateAffiliateBody,
} from '../../../../src/server/affiliates';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const row = await getAffiliateById(c.req.param('id')!);
  return row ? ok(c, serializeAffiliate(row)) : fail(c, 404, 'Affiliate not found');
});

export const PUT = defineHandler.withValidator({ body: updateAffiliateBody })(async (c, { body }) => {
  const row = await updateAffiliate(c.req.param('id')!, body);
  return row ? ok(c, serializeAffiliate(row)) : fail(c, 404, 'Affiliate not found');
});

export const DELETE = defineHandler(async (c) => {
  await deleteAffiliate(c.req.param('id')!);
  return ok(c, null);
});
