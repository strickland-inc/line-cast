// GET /api/users/:id/accounts（owner・admin）。ユーザーに結ばれた友だち
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { listUserAccounts } from '../../../../src/server/users';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await listUserAccounts(c.req.param('id')!)));
