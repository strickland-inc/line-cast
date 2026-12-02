import { defineHandler } from 'void';
import { liffMenus } from '../../../../../src/server/booking/salon-liff';

export const GET = defineHandler(liffMenus);
