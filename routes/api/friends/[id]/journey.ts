import { defineHandler } from 'void';
import { getFriendJourney } from '../../../../src/server/affiliates';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, { events: await getFriendJourney(c.req.param('id')!) }));
