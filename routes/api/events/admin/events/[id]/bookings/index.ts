import { defineHandler } from 'void';
import { listBookings } from '../../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listBookings(c));
