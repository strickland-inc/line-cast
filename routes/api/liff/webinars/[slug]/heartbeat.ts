// POST /api/liff/webinars/:slug/heartbeat（LIFF）。再生位置の記録と視聴のマイル
import { defineHandler } from 'void';
import { heartbeat, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, heartbeat));
