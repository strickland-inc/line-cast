// GET /api/mileage/rules（既定のプログラムのルール）と POST /api/mileage/rules（owner・admin。作成）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { createMileageRule, createMileageRuleBody, listMileageRules, serializeMileageRule } from '../../../../src/server/scoring';

export const GET = defineHandler(async (c) => ok(c, (await listMileageRules()).map(serializeMileageRule)));

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: createMileageRuleBody })(async (c, { body }) =>
    ok(c, serializeMileageRule(await createMileageRule(body)), 201),
  ),
);
