// GET・PUT /api/booking/admin/staff/:id/menus?account_id=（スタッフ × メニューの提供表）
import { defineHandler } from 'void';
import { getStaffMenus, putStaffMenus } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(getStaffMenus);
export const PUT = defineHandler(putStaffMenus);
