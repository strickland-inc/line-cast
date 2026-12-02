import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { friendDebug } from '../../../../src/server/crm/admin-ops';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await friendDebug(c.req.param('id')!)));
