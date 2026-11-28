// PATCH /api/conversions/events/:id/approval（owner・admin。アフィリエイトの CV の承認と却下）
import { defineHandler } from 'void';
import { approvalBody } from '../../../../../src/server/affiliates';
import { requireRole } from '../../../../../src/server/auth';
import { decideConversionApproval } from '../../../../../src/server/conversions';
import { ok } from '../../../../../src/server/http';

export const PATCH = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: approvalBody })(async (c, { body }) =>
    ok(c, await decideConversionApproval(c.req.param('id')!, body.status)),
  ),
);
