// POST /api/liff/webinars/:slug/consultation-book（LIFF）。個別相談の予約と Meet の作成
import { defineHandler } from 'void';
import { consultationBook, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, consultationBook, { okEnvelope: true }));
