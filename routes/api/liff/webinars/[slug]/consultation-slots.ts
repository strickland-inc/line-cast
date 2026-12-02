import { defineHandler } from 'void';
import { consultationSlots, handleLiff } from '../../../../../src/server/webinars';

export const GET = defineHandler((c) => handleLiff(c, consultationSlots, { okEnvelope: true }));
