// POST /api/liff/affiliate/register（LIFF。何度呼んでも同じ結果。新規でも 200）
import { defineHandler } from 'void';
import { readJsonObject, registerSelfAffiliate, resolveFriendFromLineToken } from '../../../../src/server/affiliates';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  const friend = await resolveFriendFromLineToken(typeof body.lineAccessToken === 'string' ? body.lineAccessToken : null);
  return c.json(await registerSelfAffiliate(friend));
});
