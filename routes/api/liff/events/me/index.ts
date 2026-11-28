// GET /api/liff/events/me（自分の予約。tab=past か upcoming）
import { defineHandler } from 'void';
import { listMyBookings } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => listMyBookings(c));
