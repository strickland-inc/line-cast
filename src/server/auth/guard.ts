import type { Context, MiddlewareHandler } from 'hono';
import { SAFE_METHODS, verifyCsrf } from './csrf';
import { authenticateApiToken, readCredentials } from './session';

export type ApiAccess = 'skip' | 'public' | 'optional' | 'staff';

interface PublicRule {
  path: string | RegExp;
  method?: string;
  prefix?: boolean;
}

export const PUBLIC_API_RULES: readonly PublicRule[] = [
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/submit$/ },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/opened$/ },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/partial$/ },
  { path: '/api/affiliates/click' },
  { path: '/api/rich-menu-images/', prefix: true },
  { path: '/api/liff/', prefix: true },
  { path: '/api/auth/login' },
  { path: '/api/auth/logout' },
  { path: '/api/integrations/stripe/webhook' },
  { path: /^\/api\/webhooks\/incoming\/[^/]+\/receive$/ },
  { method: 'GET', path: '/api/booking/google-calendar/oauth/callback' },
  { path: '/api/qr' },
  { path: '/api/health' },
  { method: 'POST', path: '/api/meet-callback' },
];

function matches(rule: PublicRule, method: string, path: string): boolean {
  if (rule.method && rule.method !== method) return false;
  if (typeof rule.path !== 'string') return rule.path.test(path);
  return rule.prefix ? path.startsWith(rule.path) : path === rule.path;
}

export function apiAccessFor(method: string, path: string): ApiAccess {
  if (!path.startsWith('/api/')) return 'skip';
  const upper = method.toUpperCase();
  if (upper === 'GET' && /^\/api\/forms\/[^/]+$/.test(path)) return 'optional';
  if (PUBLIC_API_RULES.some((rule) => matches(rule, upper, path))) return 'public';
  return 'staff';
}

function unauthorized(c: Context) {
  return c.json({ success: false as const, error: 'Unauthorized' }, 401);
}

export const apiAuthGuard: MiddlewareHandler = async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const access = apiAccessFor(c.req.method, path);
  if (access === 'skip' || access === 'public') return next();

  const { bearer, cookie, token } = readCredentials(c);
  const staff = await authenticateApiToken(token);

  if (access === 'optional') {
    if (staff) c.set('staff', staff);
    return next();
  }

  if (!staff) return unauthorized(c);

  if (!bearer && cookie && !SAFE_METHODS.has(c.req.method.toUpperCase()) && !verifyCsrf(c)) {
    return c.json({ success: false as const, error: 'CSRF token mismatch' }, 403);
  }

  c.set('staff', staff);
  return next();
};
