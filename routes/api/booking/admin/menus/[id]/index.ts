import { defineHandler } from 'void';
import { deleteMenu, updateMenu } from '../../../../../../src/server/booking/salon-admin';

export const PUT = defineHandler(updateMenu);
export const DELETE = defineHandler(deleteMenu);
