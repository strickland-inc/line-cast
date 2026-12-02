import { defineHandler } from 'void';
import { issueSelfLink, readJsonObject, resolveFriendFromLineToken } from '../../../../src/server/affiliates';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  const friend = await resolveFriendFromLineToken(typeof body.lineAccessToken === 'string' ? body.lineAccessToken : null);
  return c.json(await issueSelfLink(friend, body));
});
