import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = { success: false; error: string };

export function ok<T, E extends Record<string, unknown> = Record<never, never>>(
  c: Context,
  data: T,
  status: ContentfulStatusCode = 200,
  extra?: E,
) {
  const body = { success: true as const, data, ...(extra ?? ({} as E)) };
  return c.json(body as ApiSuccess<T> & E, status);
}

export function fail(c: Context, status: ContentfulStatusCode, error: string) {
  return c.json({ success: false as const, error } satisfies ApiFailure, status);
}

export class ApiError extends HTTPException {
  constructor(status: ContentfulStatusCode, error: string) {
    super(status, { message: error });
    this.name = 'ApiError';
  }
}

export function isApiPath(pathname: string): boolean {
  return pathname.startsWith('/api/');
}

export function errorToResponse(error: unknown): Response {
  if (error instanceof HTTPException) {
    if (!(error instanceof ApiError) && error.res) return error.getResponse();
    const status = error.status;
    const message = error.message || defaultMessage(status);
    return Response.json({ success: false, error: message } satisfies ApiFailure, { status });
  }
  return Response.json({ success: false, error: 'Internal server error' } satisfies ApiFailure, {
    status: 500,
  });
}

function defaultMessage(status: number): string {
  if (status === 400) return 'Bad request';
  if (status === 401) return 'Unauthorized';
  if (status === 403) return 'Forbidden';
  if (status === 404) return 'Not found';
  if (status === 409) return 'Conflict';
  return 'Internal server error';
}

export async function rewriteValidationFailure(res: Response): Promise<Response | null> {
  if (res.status !== 400) return null;
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) return null;
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || 'success' in body) return null;
  const { error, issues } = body as { error?: unknown; issues?: unknown };
  let message: string | null = null;
  if (error === 'Validation failed' && Array.isArray(issues)) {
    message = firstIssueMessage(issues) ?? 'Validation failed';
  } else if (error === 'Invalid JSON body' || error === 'Invalid form body') {
    message = error;
  }
  if (message === null) return null;
  return Response.json({ success: false, error: message } satisfies ApiFailure, { status: 400 });
}

function firstIssueMessage(slots: unknown[]): string | null {
  for (const slot of slots) {
    const inner = (slot as { issues?: Array<{ message?: unknown }> }).issues;
    const message = inner?.find((issue) => typeof issue.message === 'string')?.message;
    if (typeof message === 'string') return message;
  }
  return null;
}

export interface LimitOffsetOptions {
  defaultLimit: number;
  maxLimit?: number;
  minLimit?: number;
}

export function readLimitOffset(c: Context, options: LimitOffsetOptions): { limit: number; offset: number } {
  const limit = clampInt(c.req.query('limit'), options.defaultLimit, options.minLimit ?? 1, options.maxLimit);
  const offset = clampInt(c.req.query('offset'), 0, 0, undefined);
  return { limit, offset };
}

export function readPage(
  c: Context,
  options: LimitOffsetOptions,
): { page: number; limit: number; offset: number } {
  const limit = clampInt(c.req.query('limit'), options.defaultLimit, options.minLimit ?? 1, options.maxLimit);
  const page = clampInt(c.req.query('page'), 1, 1, undefined);
  return { page, limit, offset: (page - 1) * limit };
}

export function pageEnvelope<T>(
  items: T[],
  total: number,
  paging: { limit: number; offset: number },
): { items: T[]; total: number; page: number; limit: number; hasNextPage: boolean } {
  const { limit, offset } = paging;
  return {
    items,
    total,
    page: Math.floor(offset / limit) + 1,
    limit,
    hasNextPage: offset + limit < total,
  };
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number | undefined): number {
  const parsed = raw === undefined || raw === '' ? Number.NaN : Number.parseInt(raw, 10);
  let value = Number.isFinite(parsed) ? parsed : fallback;
  if (value < min) value = min;
  if (max !== undefined && value > max) value = max;
  return value;
}
