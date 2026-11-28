// GET /r/:ref（公開）。友だち追加の着地ページ。スマートフォンは「LINEで開く」、PC は QR（src/server/liff/landing.ts）
import { defineHandler } from 'void';
import { landingPage, toResponse } from '../../../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await landingPage({ ref: c.req.param('ref')!, url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
