import { defineHandler } from 'void';
import { adminAuthConfig, destroySession } from '../../../src/server/auth/session';
import { ok } from '../../../src/server/http';

export const POST = defineHandler((c) => {
  destroySession(c, adminAuthConfig(c).sameSite);
  return ok(c, null);
});
