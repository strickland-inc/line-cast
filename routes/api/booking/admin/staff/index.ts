// GET・POST /api/booking/admin/staff?account_id=
import { defineHandler } from 'void';
import { createStaff, listStaff } from '../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(listStaff);
export const POST = defineHandler(createStaff);
