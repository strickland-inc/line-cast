import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ValidationError } from 'void/handler';
import adminShellMiddleware from '../../../middleware/07.admin-shell';
import type { AdminSharedData } from '../../../src/server/admin-shell';
import { createStaff } from '../../helpers';
import type { StaffRow } from '../../helpers/factories';

type Handler = (c: Context) => unknown;

export interface PageCallOptions {
  method?: 'GET' | 'POST';
  path?: string;
  staff?: StaffRow | 'none';
  accountId?: string;
  json?: unknown;
  form?: Record<string, string>;
  withShell?: boolean;
}

export interface PageCallResult<T = any> {
  status: number;
  ok: boolean;
  props: T;
  message: string;
  errors: Record<string, string>;
  location: string | null;
  setCookies: string[];
  shared: AdminSharedData | undefined;
}

export function staffWith(role: 'owner' | 'admin' | 'staff'): Promise<StaffRow> {
  return createStaff({ role });
}

export async function callPage<T = any>(handler: Handler | null, options: PageCallOptions = {}): Promise<PageCallResult<T>> {
  const method = options.method ?? 'GET';
  const path = options.path ?? '/admin/test';
  let props: unknown;
  let gotProps = false;
  let shared: AdminSharedData | undefined;
  const app = new Hono();
  if (options.withShell) app.use(adminShellMiddleware as unknown as MiddlewareHandler);
  app.all('*', async (c) => {
    try {
      const value = handler ? await handler(c) : {};
      shared = c.get('shared' as never) as AdminSharedData | undefined;
      if (value instanceof Response) return value;
      props = value;
      gotProps = true;
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ValidationError) return c.json({ errors: error.errors }, 422);
      if (error instanceof HTTPException) return error.getResponse();
      throw error;
    }
  });
  const headers = new Headers();
  const cookies: string[] = [];
  const staff = options.staff === undefined ? await createStaff({ role: 'owner' }) : options.staff;
  if (staff !== 'none') cookies.push(`lh_admin_session=${encodeURIComponent(staff.apiKey!)}`);
  if (options.accountId) cookies.push(`lc_account=${encodeURIComponent(options.accountId)}`);
  if (cookies.length) headers.set('cookie', cookies.join('; '));
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers.set('content-type', 'application/json');
  } else if (options.form) {
    body = new URLSearchParams(options.form).toString();
    headers.set('content-type', 'application/x-www-form-urlencoded');
  }
  const res = await app.request(new URL(path, 'https://linecast.test').toString(), { method, headers, body });
  const text = await res.text();
  let errors: Record<string, string> = {};
  let status = res.status;
  try {
    const parsed = JSON.parse(text) as { errors?: Record<string, string>; issues?: Array<{ issues?: Array<{ message: string; path?: string | Array<string | number> }> }> };
    if (status === 422 && parsed.errors) errors = parsed.errors;
    if (status === 400 && parsed.issues) {
      for (const slot of parsed.issues) for (const issue of slot.issues ?? []) errors[Array.isArray(issue.path) ? issue.path.join('.') : (issue.path ?? '')] ??= issue.message;
      status = 422;
    }
  } catch {
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    props: (gotProps ? props : undefined) as T,
    message: text,
    errors,
    location: res.headers.get('location'),
    setCookies: res.headers.getSetCookie(),
    shared,
  };
}
