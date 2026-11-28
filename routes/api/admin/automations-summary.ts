// GET /api/admin/automations-summary（owner・admin）。自動化ルールの要約
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { automationsSummary } from '../../../src/server/crm/admin-ops';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await automationsSummary()));
