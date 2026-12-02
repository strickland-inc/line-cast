import { defineHandler } from 'void';
import { issueCsrfToken } from '../../../src/server/auth/csrf';
import { currentStaff } from '../../../src/server/auth/roles';
import { adminAuthConfig } from '../../../src/server/auth/session';
import { ok } from '../../../src/server/http';

export const GET = defineHandler((c) => {
  const staff = currentStaff(c);
  const csrfToken = issueCsrfToken(c, adminAuthConfig(c).sameSite);
  return ok(c, staff, 200, { csrfToken });
});
