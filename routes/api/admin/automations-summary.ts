import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { automationsSummary } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await automationsSummary()));
