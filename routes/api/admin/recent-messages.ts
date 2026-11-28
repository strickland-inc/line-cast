// GET /api/admin/recent-messages（owner・admin）。直近のメッセージ（`?limit=`、既定 20、上限 100）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { recentMessages } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await recentMessages(c.req.query('limit'))));
