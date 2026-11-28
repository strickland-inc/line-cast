// GET /api/liff/events/:id（公開のイベント。トークンがあれば既存の予約を添える）
import { defineHandler } from 'void';
import { getPublicEvent } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => getPublicEvent(c));
