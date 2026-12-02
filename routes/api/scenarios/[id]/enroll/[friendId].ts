import { defineHandler } from 'void';
import { ok } from '../../../../../src/server/http';
import { enrollManually, serializeFriendScenario } from '../../../../../src/server/scenario-admin';

export const POST = defineHandler(async (c) => {
  const enrollment = await enrollManually(c.req.param('id')!, c.req.param('friendId')!);
  return ok(c, serializeFriendScenario(enrollment), 201);
});
