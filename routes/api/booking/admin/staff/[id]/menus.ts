import { defineHandler } from 'void';
import { getStaffMenus, putStaffMenus } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(getStaffMenus);
export const PUT = defineHandler(putStaffMenus);
