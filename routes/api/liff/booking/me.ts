import { defineHandler } from 'void';
import { liffMyBookings } from '../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffMyBookings);
