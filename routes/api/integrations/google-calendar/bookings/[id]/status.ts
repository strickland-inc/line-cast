// PUT /api/integrations/google-calendar/bookings/:id/status（cancelled なら Google の予定を消す。行が無くても成功）
import { defineHandler } from 'void';
import { LEGACY_BOOKING_STATUSES, readJsonObject, updateLegacyBookingStatus, type LegacyBookingStatus } from '../../../../../../src/server/calendar';
import { fail, ok } from '../../../../../../src/server/http';

export const PUT = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  const status = body.status;
  if (typeof status !== 'string' || !(LEGACY_BOOKING_STATUSES as readonly string[]).includes(status)) {
    return fail(c, 400, 'status must be confirmed, cancelled, or completed');
  }
  await updateLegacyBookingStatus(c.req.param('id')!, status as LegacyBookingStatus);
  return ok(c, null);
});
