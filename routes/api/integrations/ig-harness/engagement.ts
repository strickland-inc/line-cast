// POST /api/integrations/ig-harness/engagement（IG Harness からの反応イベント。staff の API キーで呼ぶ）
// 誤りの文は snake_case のコード（invalid_json、invalid_identity、invalid_event_type、metadata_too_large、
// friend_not_found、internal_error）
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
