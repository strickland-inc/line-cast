// GET /api/booking/admin/menus/:id/staff?account_id=（代理予約の画面用。LIFF 版と同じ形）
import { defineHandler } from 'void';
import { adminMenuStaff } from '../../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(adminMenuStaff);
