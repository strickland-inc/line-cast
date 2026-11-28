// POST /api/liff/booking/requests?liffId=（LIFF の ID トークン、Idempotency-Key 必須）
import { defineHandler } from 'void';
import { liffCreateRequest } from '../../../../src/server/booking/salon-liff';

export const POST = defineHandler(liffCreateRequest);
