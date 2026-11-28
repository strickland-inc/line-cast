// GET /api/events/admin/events/:id/bookings（query status、slot_id）
import { defineHandler } from 'void';
import { listBookings } from '../../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listBookings(c));
