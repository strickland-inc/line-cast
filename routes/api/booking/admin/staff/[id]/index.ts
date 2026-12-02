import { defineHandler } from 'void';
import { deleteStaff, updateStaff } from '../../../../../../src/server/booking/salon-admin';

export const PUT = defineHandler(updateStaff);
export const DELETE = defineHandler(deleteStaff);
