// GET /o（公開）。liffId を明示して LINE で開く。ref の解決も記録もしない（src/server/liff/landing.ts）
import { defineHandler } from 'void';
import { openLiffPage, toResponse } from '../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await openLiffPage({ url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
