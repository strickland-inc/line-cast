// GET（一覧）・POST（作成）/api/events/admin/events。query の account_id が要る
import { defineHandler } from 'void';
import { createEvent, listEvents } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listEvents(c));
export const POST = defineHandler((c) => createEvent(c));
