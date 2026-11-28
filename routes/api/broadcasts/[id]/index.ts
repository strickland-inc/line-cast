// GET /api/broadcasts/:id、PUT（下書き・予約の編集。予約にするのは owner・admin）、DELETE（無くても成功）
import { defineHandler } from 'void';
import { currentStaff } from '../../../../src/server/auth';
import {
  deleteBroadcastFromRequest,
  getBroadcastById,
  readJson,
  serializeBroadcast,
  updateBroadcastFromRequest,
} from '../../../../src/server/broadcasts';
import { fail, ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const row = await getBroadcastById(c.req.param('id')!);
  if (!row) return fail(c, 404, 'Broadcast not found');
  return ok(c, serializeBroadcast(row));
});

export const PUT = defineHandler(async (c) =>
  ok(c, await updateBroadcastFromRequest(currentStaff(c), c.req.param('id')!, await readJson(c.req))),
);

export const DELETE = defineHandler(async (c) => {
  await deleteBroadcastFromRequest(c.req.param('id')!);
  return ok(c, null);
});
