// POST /api/liff/affiliate/offers/:id/enroll（LIFF。案件に参加。何度呼んでも同じリンク）
import { defineHandler } from 'void';
import { enrollSelfInOffer, readJsonObject, resolveFriendFromLineToken } from '../../../../../../src/server/affiliates';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  const friend = await resolveFriendFromLineToken(typeof body.lineAccessToken === 'string' ? body.lineAccessToken : null);
  return c.json(await enrollSelfInOffer(friend, c.req.param('id')!));
});
