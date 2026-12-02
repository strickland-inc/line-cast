import { defineHandler } from 'void';
import { patchRequest } from '../../../../../src/server/booking/salon-admin';

export const PATCH = defineHandler(patchRequest);
