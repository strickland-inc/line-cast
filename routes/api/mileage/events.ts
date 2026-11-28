// POST /api/mileage/events（外部の製品や SNS からの行動イベント。記録してキューに積むだけで 202）
import { defineHandler } from 'void';
import { fail, ok } from '../../../src/server/http';
import { ingestMileageEvent, readJsonObject } from '../../../src/server/scoring';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c.req);
  if (!body) return fail(c, 400, 'Invalid JSON body');
  const result = await ingestMileageEvent(body);
  if (!result.ok) return fail(c, result.status, result.error);
  return ok(c, { eventId: result.eventId, queued: true }, 202);
});
