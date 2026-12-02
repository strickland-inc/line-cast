import { defineHandler } from 'void';
import { listBookings, serializeBooking } from '../../../../../src/server/calendar';
import { ok } from '../../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const rows = await listBookings({ connectionId: c.req.query('connectionId') || undefined, friendId: c.req.query('friendId') || undefined });
  return ok(c, rows.map((b) => serializeBooking(b, true)));
});
