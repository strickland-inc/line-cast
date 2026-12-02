import { lineAccounts } from '@schema';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { readSelectedAccountId } from '../admin-shell';
import type { AuthenticatedStaff } from '../auth/types';

export async function selectedAccountSummary(c: Context): Promise<{ id: string; name: string; liffId: string | null } | null> {
  const id = await readSelectedAccountId(c);
  if (!id) return null;
  const [row] = await db
    .select({ id: lineAccounts.id, name: lineAccounts.name, liffId: lineAccounts.liffId })
    .from(lineAccounts)
    .where(eq(lineAccounts.id, id))
    .limit(1);
  return row ? { id: row.id, name: row.name, liffId: row.liffId } : null;
}

export function workerBase(c: Context): string {
  return (env.WORKER_URL?.trim() || new URL(c.req.url).origin).replace(/\/+$/, '');
}

export type HandlerMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface InvokeOptions {
  method: HandlerMethod;
  pattern: string;
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
  body?: unknown;
  staff: AuthenticatedStaff;
}

export interface InvokeResult<T> {
  status: number;
  ok: boolean;
  data: T | null;
  error: string | null;
}

function fillPattern(pattern: string, params: Record<string, string> = {}): string {
  return pattern.replace(/:([A-Za-z_]+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`missing param ${name}`);
    return encodeURIComponent(value);
  });
}

export async function invokeAdminHandler<T = Record<string, unknown>>(
  c: Context,
  handler: (c: Context) => Promise<Response> | Response,
  options: InvokeOptions,
): Promise<InvokeResult<T>> {
  const app = new Hono<{ Variables: { staff: AuthenticatedStaff } }>();
  app.on(options.method, options.pattern, (inner) => {
    inner.set('staff', options.staff);
    return handler(inner as unknown as Context);
  });
  const url = new URL(fillPattern(options.pattern, options.params), new URL(c.req.url).origin);
  for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined) url.searchParams.set(key, value);

  const headers = new Headers();
  const origin = c.req.header('origin');
  if (origin) headers.set('origin', origin);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  let executionCtx: Parameters<typeof app.request>[3];
  try {
    executionCtx = c.executionCtx;
  } catch {
    executionCtx = undefined;
  }
  const res = await app.request(url.toString(), { method: options.method, headers, body }, c.env, executionCtx);
  let data: T | null = null;
  if (res.status !== 204 && (res.headers.get('content-type') ?? '').includes('application/json')) {
    data = (await res.json()) as T;
  }
  const payload = data as { error?: unknown } | null;
  const error = !res.ok && payload && typeof payload.error === 'string' ? payload.error : null;
  return { status: res.status, ok: res.ok, data, error: res.ok ? null : (error ?? `status_${res.status}`) };
}

export function failAction(status: number, message: string): never {
  const code = status >= 500 ? 502 : status === 401 || status === 403 ? 403 : status === 404 ? 404 : status === 409 ? 409 : status === 400 ? 400 : 422;
  throw new HTTPException(code as 400, { message });
}

export function ensureOk<T>(result: InvokeResult<T>, messages: Record<string, string>, fallback: string): T | null {
  if (result.ok) return result.data;
  failAction(result.status, (result.error && messages[result.error]) || fallback);
}
