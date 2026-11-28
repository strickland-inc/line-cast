// GET /api/liff/booking/menus?liffId=（公開。liffId でアカウントを引くだけ）
import { defineHandler } from 'void';
import { liffMenus } from '../../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffMenus);
