// GET /api/affiliates-report（全アフィリエイターの旧版レポート。query startDate・endDate）
import { defineHandler } from 'void';
import { getAllAffiliatesReport } from '../../src/server/affiliates';
import { ok } from '../../src/server/http';

export const GET = defineHandler(async (c) =>
  ok(c, await getAllAffiliatesReport({ startDate: c.req.query('startDate') || undefined, endDate: c.req.query('endDate') || undefined })),
);
