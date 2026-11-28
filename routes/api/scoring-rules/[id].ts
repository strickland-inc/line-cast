// GET /api/scoring-rules/:id（updatedAt を返さない）
// PUT・DELETE /api/scoring-rules/:id（owner・admin。DELETE は無くても 200）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { fail, ok } from '../../../src/server/http';
import { deleteScoringRule, getScoringRuleById, updateScoringRule, updateScoringRuleBody } from '../../../src/server/scoring';

export const GET = defineHandler(async (c) => {
  const row = await getScoringRuleById(c.req.param('id')!);
  if (!row) return fail(c, 404, 'Not found');
  return ok(c, { id: row.id, name: row.name, eventType: row.eventType, scoreValue: row.scoreValue, isActive: Boolean(row.isActive), createdAt: row.createdAt });
});

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: updateScoringRuleBody })(async (c, { body }) => {
    const id = c.req.param('id')!;
    await updateScoringRule(id, body);
    const row = await getScoringRuleById(id);
    if (!row) return fail(c, 404, 'Not found');
    return ok(c, { id: row.id, name: row.name, eventType: row.eventType, scoreValue: row.scoreValue, isActive: Boolean(row.isActive) });
  }),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteScoringRule(c.req.param('id')!);
  return ok(c, null);
});
