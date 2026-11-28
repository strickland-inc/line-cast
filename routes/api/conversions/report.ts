// GET /api/conversions/report（CV ポイントごとの集計）
import { defineHandler } from 'void';
import { getConversionReport } from '../../../src/server/conversions';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) =>
  ok(c, await getConversionReport({ startDate: c.req.query('startDate') || undefined, endDate: c.req.query('endDate') || undefined })),
);
