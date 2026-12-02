import { defineHandler } from 'void';
import { deleteEvent, getEvent, updateEvent } from '../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => getEvent(c));
export const PUT = defineHandler((c) => updateEvent(c));
export const DELETE = defineHandler((c) => deleteEvent(c));
