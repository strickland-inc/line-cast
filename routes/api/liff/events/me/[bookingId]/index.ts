// GET /api/liff/events/me/:bookingId
import { defineHandler } from 'void';
import { getMyBooking } from '../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => getMyBooking(c));
