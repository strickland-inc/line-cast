// GET・PUT /api/booking/admin/staff/:id/availability-rules?account_id=（曜日ごとの受付時間）
import { defineHandler } from 'void';
import { getAvailabilityRules, putAvailabilityRules } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(getAvailabilityRules);
export const PUT = defineHandler(putAvailabilityRules);
