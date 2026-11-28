// GET /api/liff/webinars/:slug/consultation-slots（LIFF）。個別相談の空き枠
import { defineHandler } from 'void';
import { consultationSlots, handleLiff } from '../../../../../src/server/webinars';

export const GET = defineHandler((c) => handleLiff(c, consultationSlots, { okEnvelope: true }));
