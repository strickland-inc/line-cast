// DELETE /api/booking/admin/staff/:id/shifts/:shiftId?account_id=
import { defineHandler } from 'void';
import { deleteShift } from '../../../../../../../src/server/booking/salon-admin';

export const DELETE = defineHandler(deleteShift);
