// GET /auth/oauth（公開）。端末を見ずに必ず LINE ログインへ 302 する（src/server/liff/login.ts）
import { defineHandler } from 'void';
import { startOAuth, toResponse } from '../../src/server/liff';

export const GET = defineHandler(async (c) => toResponse(await startOAuth({ url: new URL(c.req.url) })));
