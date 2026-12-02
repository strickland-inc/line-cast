import { defineHandler } from 'void';
import { requireRole } from '../../../../../src/server/auth';
import { resetBroadcastToDraft } from '../../../../../src/server/crm/admin-ops';
import { ok } from '../../../../../src/server/http';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await resetBroadcastToDraft(c.req.param('id')!)));
