import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ValidationError } from 'void/handler';
import { createStaff } from '../../helpers';
import type { StaffRow } from '../../helpers/factories';

type Handler = (c: Context) => unknown;

export interface PageCallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path?: string;
  staff?: StaffRow | 'none';
  accountId?: string;
  json?: unknown;
}

export interface PageCallResult<T = any> {
  status: number;
  ok: boolean;
  props: T;
  message: string;
  errors: Record<string, string>;
  location: string | null;
}

function flattenIssues(body: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const issues = (body as { issues?: Array<{ issues?: Array<{ message: string; path?: string | Array<string | number> }> }> })?.issues;
  for (const slot of issues ?? []) {
    for (const issue of slot.issues ?? []) {
      const key = Array.isArray(issue.path) ? issue.path.join('.') : (issue.path ?? '');
      if (key && !(key in out)) out[key] = issue.message;
    }
  }
  return out;
}

export function staffWith(role: 'owner' | 'admin' | 'staff'): Promise<StaffRow> {
  return createStaff({ role });
}

export async function callPage<T = any>(handler: Handler, options: PageCallOptions = {}): Promise<PageCallResult<T>> {
  const method = options.method ?? 'GET';
  const path = options.path ?? '/admin/test';
  let captured: { kind: 'props'; value: unknown } | { kind: 'response'; value: Response } | null = null;
  const app = new Hono();
  app.all('*', async (c) => {
    try {
      const value = await handler(c);
      if (value instanceof Response) {
        captured = { kind: 'response', value };
        return value;
      }
      captured = { kind: 'props', value };
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ValidationError) {
        return c.json({ errors: error.errors }, 422);
      }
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
  let body: string | undefined;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers.set('content-type', 'application/json');
  }
  const res = await app.request(new URL(path, 'https://linecast.test').toString(), { method, headers, body });
  const text = await res.clone().text();
  const result: PageCallResult<T> = {
    status: res.status,
    ok: res.status >= 200 && res.status < 300,
    props: undefined as T,
    message: '',
    errors: {},
    location: res.headers.get('location'),
  };
  const done = captured as { kind: 'props'; value: unknown } | { kind: 'response'; value: Response } | null;
  if (done?.kind === 'props') {
    result.props = done.value as T;
    return result;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (res.status === 422 && parsed && typeof parsed === 'object' && 'errors' in parsed) {
    result.errors = (parsed as { errors: Record<string, string> }).errors;
  } else if (res.status === 400 && parsed && typeof parsed === 'object' && 'issues' in parsed) {
    result.errors = flattenIssues(parsed);
    result.status = 422;
  }
  result.message = text;
  return result;
}
