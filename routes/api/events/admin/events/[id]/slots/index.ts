// GET（枠の一覧）・POST（枠の一括追加）/api/events/admin/events/:id/slots
import { defineHandler } from 'void';
import { createSlots, listSlots } from '../../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listSlots(c));
export const POST = defineHandler((c) => createSlots(c));
