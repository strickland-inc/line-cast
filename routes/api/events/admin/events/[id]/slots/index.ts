import { defineHandler } from 'void';
import { createSlots, listSlots } from '../../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listSlots(c));
export const POST = defineHandler((c) => createSlots(c));
