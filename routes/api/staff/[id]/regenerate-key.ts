// POST /api/staff/:id/regenerate-key。API キーを作り直し、伏せずに返す。owner だけ
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth/roles';
import { ok } from '../../../../src/server/http';
import { regenerateStaffApiKey } from '../../../../src/server/staff';

export const POST = defineHandler(requireRole('owner'), async (c) => {
  const apiKey = await regenerateStaffApiKey(c.req.param('id')!);
  return ok(c, { apiKey });
});
