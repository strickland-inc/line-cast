import { defineHandler } from 'void';
import { pendingCount } from '../../../../src/server/booking/salon-admin';

export const GET = defineHandler(pendingCount);
