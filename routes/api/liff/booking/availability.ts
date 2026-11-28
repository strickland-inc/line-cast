// GET /api/liff/booking/availability?liffId=&menu_id=&staff_id=&from=&to=（公開）
import { defineHandler } from 'void';
import { liffAvailability } from '../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffAvailability);
