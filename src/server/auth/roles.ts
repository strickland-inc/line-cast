import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from '../http';
import type { AuthenticatedStaff, Role } from './types';

export function requireRole(...allowed: [Role, ...Role[]]): MiddlewareHandler {
  return async (c, next) => {
    const staff = optionalStaff(c);
    if (!staff || !allowed.includes(staff.role)) {
      return c.json({ success: false as const, error: `この操作には${allowed[0]}権限が必要です` }, 403);
    }
    await next();
  };
}

export function optionalStaff(c: Context): AuthenticatedStaff | null {
  return (c.get('staff') as AuthenticatedStaff | undefined) ?? null;
}

export function currentStaff(c: Context): AuthenticatedStaff {
  const staff = optionalStaff(c);
  if (!staff) throw new ApiError(401, 'Unauthorized');
  return staff;
}
