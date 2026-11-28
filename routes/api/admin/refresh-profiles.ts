// POST /api/admin/refresh-profiles（owner・admin）。フォロー中の友だちのプロフィールを LINE から取り直す
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { refreshProfiles } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await refreshProfiles({ offset: c.req.query('offset'), limit: c.req.query('limit'), accountId: c.req.query('accountId') })),
);
