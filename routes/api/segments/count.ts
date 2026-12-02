import { defineHandler } from 'void';
import { countSegment } from '../../../src/server/broadcasts';
import { fail } from '../../../src/server/http';

export const POST = defineHandler(async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return fail(c, 400, 'Invalid segment conditions');
  }
  return c.json({ success: true as const, count: await countSegment(body) });
});
