// PUT・DELETE /api/events/admin/events/:id/slots/:slotId
import { defineHandler } from 'void';
import { deleteSlot, updateSlot } from '../../../../../../../src/server/events/booking';

export const PUT = defineHandler((c) => updateSlot(c));
export const DELETE = defineHandler((c) => deleteSlot(c));
