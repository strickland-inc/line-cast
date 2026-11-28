// GET・PUT /api/booking/admin/staff/:id/shifts?account_id=（日別のシフト。PUT は upsert）
import { defineHandler } from 'void';
import { listShifts, putShifts } from '../../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(listShifts);
export const PUT = defineHandler(putShifts);
