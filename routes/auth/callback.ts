// GET /auth/callback（公開）。LINE ログインの戻り。state は署名と期限を確かめる（src/server/liff/login.ts）
import { defineHandler } from 'void';
import { connectingIp, deferFor, handleAuthCallback, toResponse } from '../../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(
    await handleAuthCallback({
      url: new URL(c.req.url),
      userAgent: c.req.header('user-agent'),
      ip: connectingIp(c),
      defer: deferFor(c),
    }),
  ),
);
