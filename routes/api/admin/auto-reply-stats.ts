// GET /api/admin/auto-reply-stats（owner・admin）。アカウント別の自動応答の発火数（`?days=`、既定 30）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { autoReplyStats } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await autoReplyStats(c.req.query('days'))));
