import type { Context } from 'hono';
import { fail } from '../http';
import { LineApiError, LineSenderError } from '../line/errors';

export function sendFailure(c: Context, error: unknown): Response {
  if (error instanceof LineSenderError || error instanceof LineApiError) return fail(c, 500, error.message);
  throw error;
}
