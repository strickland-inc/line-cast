// POST /api/liff/events/me/:bookingId/cancel（友だちの取り消し）
import { defineHandler } from 'void';
import { cancelMyBooking } from '../../../../../../src/server/events/booking';

export const POST = defineHandler((c) => cancelMyBooking(c));
