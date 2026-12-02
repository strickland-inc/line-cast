import { defineHandler } from 'void';
import { pendingCount } from '../../../../../../src/server/events/booking';

export const GET = defineHandler((c) => pendingCount(c));
