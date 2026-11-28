// POST /api/integrations/google-calendar/book（旧来の予約。重なりの検査と Idempotency-Key は無い）
import { defineHandler } from 'void';
import { createLegacyBooking, readJsonObject, serializeBooking } from '../../../../src/server/calendar';
import { fail, ok } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const connectionId = text(body.connectionId);
  const title = text(body.title);
  const startAt = text(body.startAt);
  const endAt = text(body.endAt);
  if (!connectionId || !title || !startAt || !endAt) return fail(c, 400, 'connectionId, title, startAt, endAt are required');
  const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? (body.metadata as Record<string, unknown>) : undefined;
  const booking = await createLegacyBooking({
    connectionId,
    friendId: text(body.friendId),
    title,
    startAt,
    endAt,
    description: text(body.description) ?? undefined,
    metadata,
  });
  return ok(c, serializeBooking(booking, false), 201);
});
