// POST /api/affiliates/click（公開。LIFF が ref のたびに呼ぶ。守りはレート制限だけ）
import { defineHandler } from 'void';
import { affiliateClickBody, recordAffiliateClick } from '../../../src/server/affiliates';
import { ok } from '../../../src/server/http';

export const POST = defineHandler.withValidator({ body: affiliateClickBody })(async (c, { body }) => {
  const ipAddress = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? null;
  await recordAffiliateClick({ code: body.code, url: body.url, ipAddress });
  return ok(c, null, 201);
});
