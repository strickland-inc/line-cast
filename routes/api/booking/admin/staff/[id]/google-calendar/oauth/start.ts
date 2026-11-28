// POST /api/booking/admin/staff/:id/google-calendar/oauth/start?account_id=（認可 URL を返す）
import { defineHandler } from 'void';
import { oauthStart } from '../../../../../../../../src/server/booking/salon-calendar';

export const POST = defineHandler(oauthStart);
