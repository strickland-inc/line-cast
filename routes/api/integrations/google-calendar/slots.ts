// GET /api/integrations/google-calendar/slots?connectionId=&date=&slotMinutes=&startHour=&endHour=
import { defineHandler } from 'void';
import { computeLegacySlots, getConnection } from '../../../../src/server/calendar';
import { fail, ok } from '../../../../src/server/http';

function intParam(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export const GET = defineHandler(async (c) => {
  const connectionId = c.req.query('connectionId');
  const date = c.req.query('date');
  if (!connectionId || !date) return fail(c, 400, 'connectionId and date are required');
  // 0 や負の値で止まらない繰り返しにならないよう範囲を絞る
  const slotMinutes = intParam(c.req.query('slotMinutes'), 60, 5, 1440);
  const startHour = intParam(c.req.query('startHour'), 9, 0, 23);
  const endHour = intParam(c.req.query('endHour'), 18, 1, 24);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || slotMinutes === null || startHour === null || endHour === null || startHour >= endHour) {
    return fail(c, 400, 'invalid slot parameters');
  }
  const connection = await getConnection(connectionId);
  if (!connection) return fail(c, 404, 'Calendar connection not found');
  return ok(c, await computeLegacySlots(connection, { connectionId, date, slotMinutes, startHour, endHour }));
});
