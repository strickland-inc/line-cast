// GET /api/liff/config（公開）。liffId から bot の basicId とアカウント名（src/server/liff/api.ts）
import { defineHandler } from 'void';
import { fail, ok } from '../../../src/server/http';
import { getLiffConfig } from '../../../src/server/liff';

export const GET = defineHandler(async (c) => {
  const liffId = c.req.query('liffId');
  if (!liffId) return fail(c, 400, 'liffId is required');
  return ok(c, await getLiffConfig(liffId));
});
