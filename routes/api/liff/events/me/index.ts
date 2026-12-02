import { defineHandler } from 'void';
import { listMyBookings } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listMyBookings(c));
