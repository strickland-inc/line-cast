// GET /api/broadcasts/:id/progress（送信の進み具合）
import { defineHandler } from 'void';
import { broadcastProgress } from '../../../../src/server/broadcasts';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await broadcastProgress(c.req.param('id')!)));
