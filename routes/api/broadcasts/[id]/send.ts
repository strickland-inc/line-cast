// POST /api/broadcasts/:id/send（今すぐ送る。owner・admin）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { sendBroadcastNow } from '../../../../src/server/broadcasts';
import { sendOutcomeResponse, queueKicker } from '../../../../src/server/broadcasts/http';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  sendOutcomeResponse(c, await sendBroadcastNow(c.req.param('id')!, queueKicker(c))),
);
