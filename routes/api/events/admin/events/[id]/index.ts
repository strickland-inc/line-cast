// GET・PUT・DELETE /api/events/admin/events/:id。DELETE は論理削除で 204、有効な予約があれば 409
import { defineHandler } from 'void';
import { deleteEvent, getEvent, updateEvent } from '../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => getEvent(c));
export const PUT = defineHandler((c) => updateEvent(c));
export const DELETE = defineHandler((c) => deleteEvent(c));
