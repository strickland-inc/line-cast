// GET /api/line-accounts/delivery-health。有効なアカウントごとの、プランの残量・フォロワー・ブロック・今月の送信数
import { defineHandler } from 'void';
import { getDeliveryHealth } from '../../../src/server/accounts';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getDeliveryHealth()));
