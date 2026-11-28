// POST /api/liff/webinars/:slug/register（LIFF）。回の予約と受付確認の push
import { defineHandler } from 'void';
import { register, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, register));
