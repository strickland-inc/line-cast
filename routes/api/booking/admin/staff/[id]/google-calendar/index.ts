// GET・PUT・DELETE /api/booking/admin/staff/:id/google-calendar?account_id=
// GET は接続の状況、PUT はサービスアカウント方式で接続、DELETE は解除（OAuth なら失効も）
import { defineHandler } from 'void';
import { deleteStaffCalendar, getStaffCalendar, putStaffCalendar } from '../../../../../../../src/server/booking/salon-calendar';

export const GET = defineHandler(getStaffCalendar);
export const PUT = defineHandler(putStaffCalendar);
export const DELETE = defineHandler(deleteStaffCalendar);
