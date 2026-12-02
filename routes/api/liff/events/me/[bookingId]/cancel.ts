import { defineHandler } from 'void';
import { cancelMyBooking } from '../../../../../../src/server/events/booking';

export const POST = defineHandler((c) => cancelMyBooking(c));
