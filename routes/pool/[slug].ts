import { defineHandler } from 'void';
import { getActiveTrafficPoolBySlug, poolRedirectUrl } from '../../src/server/acquisition';
import { fail } from '../../src/server/http';

export const GET = defineHandler(async (c) => {
  const slug = c.req.param('slug')!;
  if (!(await getActiveTrafficPoolBySlug(slug))) return fail(c, 404, 'Pool not found');
  return new Response(null, { status: 302, headers: { Location: poolRedirectUrl(c.req.url, slug) } });
});
