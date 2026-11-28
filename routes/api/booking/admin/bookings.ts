// POST /api/booking/admin/bookings?account_id=（代理予約。最初から confirmed）
import { defineHandler } from 'void';
import { createProxyBooking } from '../../../../src/server/booking/salon-admin';

export const POST = defineHandler(createProxyBooking);
