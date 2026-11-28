// POST /api/events/admin/events/:id/bookings/:bookingId/cancel
import { defineHandler } from 'void';
import { cancelBookingByAdmin } from '../../../../../../../../src/server/events/booking';

export const POST = defineHandler((c) => cancelBookingByAdmin(c));
