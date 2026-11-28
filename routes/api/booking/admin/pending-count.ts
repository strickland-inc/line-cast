// GET /api/booking/admin/pending-count?account_id=（requested の件数。サイドバーのバッジ）
import { defineHandler } from 'void';
import { pendingCount } from '../../../../src/server/booking/salon-admin';

export const GET = defineHandler(pendingCount);
