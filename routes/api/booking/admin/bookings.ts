import { defineHandler } from 'void';
import { createProxyBooking } from '../../../../src/server/booking/salon-admin';

export const POST = defineHandler(createProxyBooking);
