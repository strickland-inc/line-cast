import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { readJson, sendBroadcastToSegment } from '../../../../src/server/broadcasts';
import { queueKicker, sendOutcomeResponse } from '../../../../src/server/broadcasts/http';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  sendOutcomeResponse(c, await sendBroadcastToSegment(c.req.param('id')!, await readJson(c.req), queueKicker(c))),
);
