import { defineHandler } from 'void';
import { getAvailabilityRules, putAvailabilityRules } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(getAvailabilityRules);
export const PUT = defineHandler(putAvailabilityRules);
