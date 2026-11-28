// GET /api/analytics/ref/:refCode（staff）。1つの ref の友だち。未登録の ref でも 404 にしない
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { refDetail } from '../../../../src/server/liff';

export const GET = defineHandler(async (c) =>
  ok(c, await refDetail(c.req.param('refCode')!, c.req.query('lineAccountId') || undefined)),
);
