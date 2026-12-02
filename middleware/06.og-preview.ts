import { defineMiddleware } from 'void';
import { buildOgForLiffPath, wantsLiffOgPreview } from '../src/server/acquisition/og';

export default defineMiddleware(async (c, next) => {
  const url = new URL(c.req.url);
  if (!wantsLiffOgPreview(c.req.method, url.pathname, c.req.header('user-agent'))) return next();
  return c.html(await buildOgForLiffPath(url));
});
