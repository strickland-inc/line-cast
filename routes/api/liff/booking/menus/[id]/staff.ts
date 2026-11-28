// GET /api/liff/booking/menus/:id/staff?liffId=（公開）
import { defineHandler } from 'void';
import { liffMenuStaff } from '../../../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffMenuStaff);
