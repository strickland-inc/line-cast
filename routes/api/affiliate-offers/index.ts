// GET /api/affiliate-offers（?activeOnly=true で有効なものだけ）
// POST /api/affiliate-offers（作成）
import { defineHandler } from 'void';
import { createAffiliateOffer, listAffiliateOffers, readJsonObject, serializeOffer } from '../../../src/server/affiliates';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) =>
  ok(c, (await listAffiliateOffers({ activeOnly: c.req.query('activeOnly') === 'true' })).map(serializeOffer)),
);

export const POST = defineHandler(async (c) => ok(c, serializeOffer(await createAffiliateOffer(await readJsonObject(c))), 201));
