import { defineHandler } from 'void';
import { updateBooking } from '../../../../../../../../src/server/events/booking';

export const PUT = defineHandler((c) => updateBooking(c));
