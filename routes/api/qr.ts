import { defineHandler } from 'void';
import { renderQrPng } from '../../src/server/qr';

export const GET = defineHandler(async (c) => {
  const data = c.req.query('data');
  if (!data) return c.text('Missing data param', 400);
  const result = await renderQrPng(data, c.req.query('size'));
  if (!result.ok) return c.text('Data too long', 400);
  return new Response(result.png as BodyInit, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
  });
});
