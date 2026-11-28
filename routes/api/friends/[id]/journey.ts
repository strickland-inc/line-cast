// GET /api/friends/:id/journey（1人の行動を古い順に。友だちが居なければ空の events）
import { defineHandler } from 'void';
import { getFriendJourney } from '../../../../src/server/affiliates';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, { events: await getFriendJourney(c.req.param('id')!) }));
