import { defineHandler } from 'void';
import { deleteStaffCalendar, getStaffCalendar, putStaffCalendar } from '../../../../../../../src/server/booking/salon-calendar';

export const GET = defineHandler(getStaffCalendar);
export const PUT = defineHandler(putStaffCalendar);
export const DELETE = defineHandler(deleteStaffCalendar);
