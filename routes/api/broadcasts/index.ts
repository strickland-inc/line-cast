// GET /api/broadcasts（一覧。?lineAccountId でそのアカウントと、それを含む重複除外配信）
// POST /api/broadcasts（作成。送らない。Idempotency-Key を受ける。予約つきは owner・admin）
import { defineHandler } from 'void';
import { currentStaff } from '../../../src/server/auth';
import { createBroadcastFromRequest, listBroadcasts, readJson, serializeBroadcast } from '../../../src/server/broadcasts';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const rows = await listBroadcasts(c.req.query('lineAccountId') || undefined);
  return ok(c, rows.map(serializeBroadcast));
});

export const POST = defineHandler(async (c) => {
  const outcome = await createBroadcastFromRequest(currentStaff(c), c.req.header('Idempotency-Key'), await readJson(c.req));
  if (outcome.replayed) c.header('Idempotency-Replayed', 'true');
  return ok(c, outcome.data, outcome.status);
});
