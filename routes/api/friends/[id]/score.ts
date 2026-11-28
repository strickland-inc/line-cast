// GET /api/friends/:id/score（今のスコアと履歴。友だちが居なくても 200）
// POST /api/friends/:id/score（手での加算。友だちが居なければ 404）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { addFriendScoreBody, addManualScore, getFriendScoreWithHistory } from '../../../../src/server/scoring';

export const GET = defineHandler(async (c) => ok(c, await getFriendScoreWithHistory(c.req.param('id')!)));

export const POST = defineHandler.withValidator({ body: addFriendScoreBody })(async (c, { body }) =>
  ok(c, await addManualScore(c.req.param('id')!, body), 201),
);
