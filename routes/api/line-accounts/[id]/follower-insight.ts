// GET /api/line-accounts/:id/follower-insight?date=yyyyMMdd。LINE のフォロワー統計（キャッシュしない）
import { defineHandler } from 'void';
import { followerInsightQuery, getFollowerInsight, requireLineAccount } from '../../../../src/server/accounts';
import { ApiError, fail, ok } from '../../../../src/server/http';

export const GET = defineHandler.withValidator({ query: followerInsightQuery })(async (c, { query }) => {
  const account = await requireLineAccount(c.req.param('id')!);
  try {
    return ok(c, await getFollowerInsight(account, query.date));
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error('GET /api/line-accounts/:id/follower-insight error:', err instanceof Error ? err.message : err);
    return fail(c, 502, 'Failed to fetch LINE follower insight');
  }
});
