import { defineHandler } from 'void';
import { listPublicSlots } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listPublicSlots(c));
