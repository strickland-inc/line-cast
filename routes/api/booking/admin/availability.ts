import { defineHandler } from 'void';
import { adminAvailability } from '../../../../src/server/booking/salon-admin';

export const GET = defineHandler(adminAvailability);
