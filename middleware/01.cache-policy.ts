import { defineMiddleware } from 'void';
import { defaultCacheControl } from '../src/server/cache-policy';

export default defineMiddleware(async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', defaultCacheControl(new URL(c.req.url).pathname));
});
