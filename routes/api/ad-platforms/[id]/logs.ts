// GET /api/ad-platforms/:id/logs（CV 送信のログ）。limit は既定 50、上限 500
import { defineHandler } from 'void';
import { AD_LOGS_DEFAULT_LIMIT, AD_LOGS_MAX_LIMIT, listAdConversionLogs } from '../../../../src/server/adplatforms';
import { ok, readLimitOffset } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const { limit } = readLimitOffset(c, { defaultLimit: AD_LOGS_DEFAULT_LIMIT, maxLimit: AD_LOGS_MAX_LIMIT });
  return ok(c, await listAdConversionLogs(c.req.param('id')!, limit));
});
