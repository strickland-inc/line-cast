import { defineHandler } from 'void';
import { createAffiliateBody, createAffiliateFromAdmin, listAffiliates, serializeAffiliate } from '../../../src/server/affiliates';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listAffiliates()).map(serializeAffiliate)));

export const POST = defineHandler.withValidator({ body: createAffiliateBody })(async (c, { body }) => {
  const { affiliate, link } = await createAffiliateFromAdmin(body);
  const data = serializeAffiliate(affiliate);
  return link === undefined ? ok(c, data, 201) : ok(c, data, 201, { link });
});
