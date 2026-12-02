import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Href } from 'void/routes';
import { readCredentials, authenticateApiToken } from './session';
import type { AuthenticatedStaff, Role } from './types';

export const ADMIN_LOGIN_PATH = '/admin/login';

export async function requirePageStaff(c: Context, ...roles: Role[]): Promise<AuthenticatedStaff> {
  const existing = c.get('staff') as AuthenticatedStaff | undefined;
  const staff = existing ?? (await authenticateApiToken(readCredentials(c).token));
  if (!staff) {
    const status = c.req.method === 'GET' || c.req.method === 'HEAD' ? 302 : 303;
    throw new HTTPException(status, { res: c.redirect(ADMIN_LOGIN_PATH as Href, status) });
  }
  c.set('staff', staff);
  if (roles.length > 0 && !roles.includes(staff.role)) {
    throw new HTTPException(403, { message: `この操作には${roles[0]}権限が必要です` });
  }
  return staff;
}
