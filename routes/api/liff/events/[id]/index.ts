import { defineHandler } from 'void';
import { getPublicEvent } from '../../../../../src/server/events/booking';

export const GET = defineHandler((c) => getPublicEvent(c));
