// GET・PATCH・DELETE /api/staff/:id。owner だけ
import { defineHandler } from 'void';
import { z } from 'zod';
import { currentStaff, requireRole } from '../../../src/server/auth/roles';
import { fail, ok } from '../../../src/server/http';
import {
  STAFF_NOT_FOUND,
  STAFF_ROLES,
  deleteStaffMember,
  getStaffMember,
  serializeStaff,
  updateStaffMember,
} from '../../../src/server/staff';

export const GET = defineHandler(requireRole('owner'), async (c) => {
  const member = await getStaffMember(c.req.param('id')!);
  if (!member) return fail(c, 404, STAFF_NOT_FOUND);
  return ok(c, serializeStaff(member));
});

const patchBody = z.object({
  name: z.string().optional(),
  email: z.string().nullable().optional(),
  role: z.enum(STAFF_ROLES, { error: 'role must be owner, admin, or staff' }).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = defineHandler(
  requireRole('owner'),
  defineHandler.withValidator({ body: patchBody })(async (c, { body }) => {
    const updated = await updateStaffMember(c.req.param('id')!, body);
    return ok(c, serializeStaff(updated));
  }),
);

export const DELETE = defineHandler(requireRole('owner'), async (c) => {
  await deleteStaffMember(c.req.param('id')!, currentStaff(c));
  return ok(c, null);
});
