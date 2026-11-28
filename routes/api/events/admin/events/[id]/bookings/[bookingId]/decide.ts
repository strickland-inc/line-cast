// POST /api/events/admin/events/:id/bookings/:bookingId/decide（confirm・reject）
import { defineHandler } from 'void';
import { decideBooking } from '../../../../../../../../src/server/events/booking';

export const POST = defineHandler((c) => decideBooking(c));
