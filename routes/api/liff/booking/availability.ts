import { defineHandler } from 'void';
import { liffAvailability } from '../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffAvailability);
