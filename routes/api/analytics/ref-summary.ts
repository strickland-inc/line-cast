// GET /api/analytics/ref-summary（staff）。ref ごとの友だち数とクリック数
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { refSummary } from '../../../src/server/liff';

export const GET = defineHandler(async (c) => ok(c, await refSummary(c.req.query('lineAccountId') || undefined)));
