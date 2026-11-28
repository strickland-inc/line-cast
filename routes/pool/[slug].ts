// GET /pool/:slug（公開）。有効なプールなら /auth/line?pool=<slug>&... へ 302。振り分けは /auth/line が行う
import { defineHandler } from 'void';
import { getActiveTrafficPoolBySlug, poolRedirectUrl } from '../../src/server/acquisition';
import { fail } from '../../src/server/http';

export const GET = defineHandler(async (c) => {
  const slug = c.req.param('slug')!;
  if (!(await getActiveTrafficPoolBySlug(slug))) return fail(c, 404, 'Pool not found');
  // c.redirect は Void の型で経路の文字列しか受けないので、Response を直に返す
  return new Response(null, { status: 302, headers: { Location: poolRedirectUrl(c.req.url, slug) } });
});
