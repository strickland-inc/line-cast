// GET /api/liff/events/:id/slots（有効で未来の枠と残り）
import { defineHandler } from 'void';
import { listPublicSlots } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listPublicSlots(c));
