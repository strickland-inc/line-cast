import { defineHandler } from 'void';
import { createBooking } from '../../../../../src/server/events/booking';

export const POST = defineHandler((c) => createBooking(c));
