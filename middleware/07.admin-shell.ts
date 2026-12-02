import { defineMiddleware } from 'void';
import type { Href } from 'void/routes';
import {
  ADMIN_LOGIN_PATH,
  currentAdminStaff,
  isGuardedAdminPath,
  loadAdminShell,
  safeAdminReturnTo,
} from '../src/server/admin-shell';

export default defineMiddleware(async (c, next) => {
  const url = new URL(c.req.url);
  if (!isGuardedAdminPath(url.pathname)) return next();

  const staff = await currentAdminStaff(c);
  if (!staff) {
    const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
    const back = safeAdminReturnTo(`${url.pathname}${url.search}`, '');
    const target = isRead && back ? `${ADMIN_LOGIN_PATH}?next=${encodeURIComponent(back)}` : ADMIN_LOGIN_PATH;
    return c.redirect(target as Href, isRead ? 302 : 303);
  }

  c.set('staff', staff);
  c.set('shared', { ...c.get('shared'), adminShell: await loadAdminShell(c, staff) });
  return next();
});
