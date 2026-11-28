// GET /api/events/admin/events/notifications/pending（承認待ちの件数）
import { defineHandler } from 'void';
import { pendingCount } from '../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => pendingCount(c));
