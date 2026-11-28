// GET /api/users-grouped（owner・admin）。アカウントをまたいで同一人物をまとめた一覧
import { defineHandler } from 'void';
import { requireRole } from '../../src/server/auth';
import { ok } from '../../src/server/http';
import { computeUsersGrouped } from '../../src/server/users';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const page = c.req.query('page');
  const pageSize = c.req.query('pageSize');
  return ok(
    c,
    await computeUsersGrouped({
      q: c.req.query('q') || undefined,
      onlyDups: c.req.query('onlyDups') === '1',
      account: c.req.query('account') || undefined,
      page: page ? Number.parseInt(page, 10) : undefined,
      pageSize: pageSize ? Number.parseInt(pageSize, 10) : undefined,
      forceRefresh: c.req.query('refresh') === '1',
    }),
  );
});
