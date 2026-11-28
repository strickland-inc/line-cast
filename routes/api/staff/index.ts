// GET /api/staff（一覧、API キーは伏せる）と POST /api/staff（作成、API キーをこの応答でだけ伏せずに返す）。owner だけ
import { defineHandler } from 'void';
import { z } from 'zod';
import { requireRole } from '../../../src/server/auth/roles';
import { ok } from '../../../src/server/http';
import { STAFF_ROLES, createStaffMember, listStaffMembers, serializeStaff } from '../../../src/server/staff';

export const GET = defineHandler(requireRole('owner'), async (c) => {
  const members = await listStaffMembers();
  return ok(c, members.map((m) => serializeStaff(m)));
});

const createBody = z.object({
  name: z.string({ error: 'name is required' }).min(1, { error: 'name is required' }),
  email: z.string().nullish(),
  role: z.enum(STAFF_ROLES, { error: 'role must be owner, admin, or staff' }),
});

export const POST = defineHandler(
  requireRole('owner'),
  defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
    const member = await createStaffMember(body);
    return ok(c, serializeStaff(member, false), 201);
  }),
);
