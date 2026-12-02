import { defineHandler } from 'void';
import { listSelfOffers, resolveFriendFromLineToken } from '../../../../../src/server/affiliates';

export const GET = defineHandler(async (c) => c.json(await listSelfOffers(await resolveFriendFromLineToken(c.req.query('lineAccessToken')))));
