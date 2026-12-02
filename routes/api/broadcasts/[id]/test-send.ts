import { defineHandler } from 'void';
import { env } from 'void/env';
import { testSendBroadcast } from '../../../../src/server/broadcasts';

export const POST = defineHandler(async (c) => {
  const workerUrl = env.WORKER_URL || new URL(c.req.url).origin;
  const result = await testSendBroadcast(c.req.param('id')!, workerUrl);
  return c.json({ success: true as const, sent: result.sent, failed: result.failed });
});
