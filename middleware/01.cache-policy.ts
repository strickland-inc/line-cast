// 1. キャッシュの既定。Cache-Control の無い応答に付ける。
// 公開キャッシュしたい応答は、ルートが自分で `public, max-age=…` を付ける。
import { defineMiddleware } from 'void';
import { defaultCacheControl } from '../src/server/cache-policy';

export default defineMiddleware(async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', defaultCacheControl(new URL(c.req.url).pathname));
});
