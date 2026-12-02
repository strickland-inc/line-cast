import { defineHandler } from 'void';
import { liffCreateRequest } from '../../../../src/server/booking/salon-liff';

export const POST = defineHandler(liffCreateRequest);
