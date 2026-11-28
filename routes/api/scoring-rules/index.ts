// GET /api/scoring-rules（一覧）と POST /api/scoring-rules（owner・admin。作成）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { createScoringRule, createScoringRuleBody, listScoringRules, serializeScoringRule } from '../../../src/server/scoring';

export const GET = defineHandler(async (c) => ok(c, (await listScoringRules()).map(serializeScoringRule)));

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: createScoringRuleBody })(async (c, { body }) => {
    const row = await createScoringRule(body);
    return ok(c, { id: row.id, name: row.name, eventType: row.eventType, scoreValue: row.scoreValue }, 201);
  }),
);
