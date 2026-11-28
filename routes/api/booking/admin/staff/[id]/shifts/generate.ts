// POST /api/booking/admin/staff/:id/shifts/generate?account_id=（週の型からシフトを一括で作る）
import { defineHandler } from 'void';
import { generateShifts } from '../../../../../../../src/server/booking/salon-admin';

export const POST = defineHandler(generateShifts);
