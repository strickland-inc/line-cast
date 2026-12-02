import { defineHandler } from 'void';
import { fail, ok } from '../../../../src/server/http';
import { ingestInstagramEngagement, readJsonObject } from '../../../../src/server/scoring';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c.req);
  if (!body) return fail(c, 400, 'invalid_json');
  const result = await ingestInstagramEngagement(body);
  if (!result.ok) return fail(c, result.status, result.error);
  return ok(c, { eventId: result.eventId, queued: true }, 202);
});
