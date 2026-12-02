import { defineHandler } from 'void';
import { createMenu, listMenus } from '../../../../../src/server/booking/salon-admin';

export const GET = defineHandler(listMenus);
export const POST = defineHandler(createMenu);
