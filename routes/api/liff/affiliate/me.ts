import { defineHandler } from 'void';
import { getSelfAffiliate, resolveFriendFromLineToken } from '../../../../src/server/affiliates';

export const GET = defineHandler(async (c) => c.json(await getSelfAffiliate(await resolveFriendFromLineToken(c.req.query('lineAccessToken')))));
