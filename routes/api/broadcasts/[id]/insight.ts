// GET /api/broadcasts/:id/insight（保存した insight。無ければ data:null と message）
import { defineHandler } from 'void';
import { getStoredInsight } from '../../../../src/server/broadcasts';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const insight = await getStoredInsight(c.req.param('id')!);
  if (!insight) return ok(c, null, 200, { message: 'Insight not yet available' });
  return ok(c, insight);
});
