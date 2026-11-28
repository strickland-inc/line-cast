// GET /auth/line（公開）。友だち追加の URL の本体。LP・SNS・広告に貼る（src/server/liff/login.ts）
import { defineHandler } from 'void';
import { startFriendAdd, toResponse } from '../../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await startFriendAdd({ url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
