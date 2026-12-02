import { defineHandler } from 'void';
import { createEvent, listEvents } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listEvents(c));
export const POST = defineHandler((c) => createEvent(c));
