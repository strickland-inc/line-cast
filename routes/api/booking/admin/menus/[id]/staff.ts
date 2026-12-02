import { defineHandler } from 'void';
import { adminMenuStaff } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(adminMenuStaff);
