// GET・PUT /api/affiliate-offers/:id
import { defineHandler } from 'void';
import { getAffiliateOfferById, readJsonObject, serializeOffer, updateAffiliateOffer } from '../../../src/server/affiliates';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const offer = await getAffiliateOfferById(c.req.param('id')!);
  return offer ? ok(c, serializeOffer(offer)) : fail(c, 404, 'Offer not found');
});

export const PUT = defineHandler(async (c) => ok(c, serializeOffer(await updateAffiliateOffer(c.req.param('id')!, await readJsonObject(c)))));
