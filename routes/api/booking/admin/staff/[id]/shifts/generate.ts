import { defineHandler } from 'void';
import { generateShifts } from '../../../../../../../src/server/booking/salon-admin';

export const POST = defineHandler(generateShifts);
