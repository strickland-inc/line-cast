import { defineHandler } from 'void';
import { getActivityDigest, parseDigestHours } from '../../../src/server/chats';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const hours = parseDigestHours(c.req.query('hours'));
  if (hours === null) return fail(c, 400, 'hours must be an integer between 1 and 168');
  return ok(c, await getActivityDigest({ hours }));
});
