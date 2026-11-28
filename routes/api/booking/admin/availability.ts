// GET /api/booking/admin/availability?account_id=&menu_id=&from=&to=（リードタイム 0 分）
import { defineHandler } from 'void';
import { adminAvailability } from '../../../../src/server/booking/salon-admin';

export const GET = defineHandler(adminAvailability);
