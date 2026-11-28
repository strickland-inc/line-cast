// GET /api/admin/friend-debug/:id（owner・admin）。友だち1件の生の値（無くても 200 で friend:null）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { friendDebug } from '../../../../src/server/crm/admin-ops';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await friendDebug(c.req.param('id')!)));
