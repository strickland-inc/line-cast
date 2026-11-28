// GET /api/liff/webinars/:slug（LIFF の ID トークン）。見逃し再生・待機ルーム・予約メニュー・ライブの状態
import { defineHandler } from 'void';
import { getViewerState, handleLiff } from '../../../../../src/server/webinars';

export const GET = defineHandler((c) => handleLiff(c, getViewerState));
