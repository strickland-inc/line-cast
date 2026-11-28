// GET /api/duplicates/stats。アカウント間の友だちの重複の統計（`?refresh=1` でメモリの集計を取り直す）
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { computeDuplicatesStats } from '../../../src/server/users';

export const GET = defineHandler(async (c) => ok(c, await computeDuplicatesStats({ forceRefresh: c.req.query('refresh') === '1' })));
