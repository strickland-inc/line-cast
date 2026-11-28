// GET /api/affiliates（一覧、ページングなし）
// POST /api/affiliates（作成。旧来の形は data だけ、コードを作る形は data の外に link を置く）
import { defineHandler } from 'void';
import { createAffiliateBody, createAffiliateFromAdmin, listAffiliates, serializeAffiliate } from '../../../src/server/affiliates';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listAffiliates()).map(serializeAffiliate)));

export const POST = defineHandler.withValidator({ body: createAffiliateBody })(async (c, { body }) => {
  const { affiliate, link } = await createAffiliateFromAdmin(body);
  const data = serializeAffiliate(affiliate);
  return link === undefined ? ok(c, data, 201) : ok(c, data, 201, { link });
});
