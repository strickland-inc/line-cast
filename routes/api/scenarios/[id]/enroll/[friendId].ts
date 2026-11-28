// POST /api/scenarios/:id/enroll/:friendId（全員。手で登録する。その場では送らず cron に任せる）
import { defineHandler } from 'void';
import { ok } from '../../../../../src/server/http';
import { enrollManually, serializeFriendScenario } from '../../../../../src/server/scenario-admin';

export const POST = defineHandler(async (c) => {
  const enrollment = await enrollManually(c.req.param('id')!, c.req.param('friendId')!);
  return ok(c, serializeFriendScenario(enrollment), 201);
});
