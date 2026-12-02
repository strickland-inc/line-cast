import { defineMiddleware } from 'void';
import { errorToResponse, isApiPath, rewriteValidationFailure } from '../src/server/http';

export default defineMiddleware(async (c, next) => {
  await next();
  if (!isApiPath(new URL(c.req.url).pathname)) return;
  if (c.error) {
    if (!(c.error instanceof Error && 'status' in c.error)) console.error(`[api] ${c.req.method} ${c.req.path}`, c.error);
    c.res = errorToResponse(c.error);
    return;
  }
  const rewritten = await rewriteValidationFailure(c.res);
  if (rewritten) c.res = rewritten;
});
