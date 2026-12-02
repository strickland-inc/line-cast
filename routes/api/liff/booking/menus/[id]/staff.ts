import { defineHandler } from 'void';
import { liffMenuStaff } from '../../../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffMenuStaff);
