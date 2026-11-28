// PUT・DELETE /api/mileage/rules/:id（owner・admin。無ければ 404）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { fail, ok } from '../../../../src/server/http';
import { deleteMileageRule, getMileageRuleById, serializeMileageRule, updateMileageRule, updateMileageRuleBody } from '../../../../src/server/scoring';

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: updateMileageRuleBody })(async (c, { body }) => {
    const row = await updateMileageRule(c.req.param('id')!, body);
    if (!row) return fail(c, 404, 'Not found');
    return ok(c, serializeMileageRule(row));
  }),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const row = await getMileageRuleById(c.req.param('id')!);
  if (!row) return fail(c, 404, 'Not found');
  await deleteMileageRule(row.id);
  return ok(c, null);
});
