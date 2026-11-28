// GET /api/qr（公開。`/r/:ref`・`/auth/line`・`/o` の PC 画面が <img> で読む）
// 外部の QR サービスへ URL を渡さないよう、Worker の中で PNG を作る。
import { defineHandler } from 'void';
import { renderQrPng } from '../../src/server/qr';

export const GET = defineHandler(async (c) => {
  const data = c.req.query('data');
  if (!data) return c.text('Missing data param', 400);
  const result = await renderQrPng(data, c.req.query('size'));
  // 入りきらない長さだけを 400 にする
  if (!result.ok) return c.text('Data too long', 400);
  return new Response(result.png as BodyInit, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
  });
});
