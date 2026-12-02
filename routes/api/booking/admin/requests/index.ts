import { defineHandler } from 'void';
import { listRequests } from '../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(listRequests);
