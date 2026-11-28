// GET /api/booking/admin/requests?account_id=&status=（省略は requested、all で全件）
import { defineHandler } from 'void';
import { listRequests } from '../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(listRequests);
