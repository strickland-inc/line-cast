import { lineAccounts } from '@schema';
import { defineHandler, defineHead, type InferProps } from 'void';
import { asc, db, eq } from 'void/db';
import { requirePageStaff } from '../../../src/server/auth/page';
import { computeDuplicatesStats, computeUsersGrouped } from '../../../src/server/users';

export const head = defineHead(() => ({ title: 'ユーザー一覧' }));

export type Props = InferProps<typeof loader>;

const PAGE_SIZE = 50;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c, 'owner', 'admin');
  const q = (c.req.query('q') ?? '').trim();
  const onlyDups = c.req.query('onlyDups') === '1';
  const account = c.req.query('account') ?? '';
  const pageParam = Number.parseInt(c.req.query('page') ?? '1', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const filters = { q, onlyDups, account, page };

  const accounts = await db
    .select({ id: lineAccounts.id, name: lineAccounts.name })
    .from(lineAccounts)
    .where(eq(lineAccounts.isActive, 1))
    .orderBy(asc(lineAccounts.name));

  try {
    const [stats, grouped] = await Promise.all([
      computeDuplicatesStats(),
      computeUsersGrouped({ q: q || undefined, onlyDups, account: account || undefined, page, pageSize: PAGE_SIZE }),
    ]);
    return {
      filters,
      accounts,
      stats: {
        totalFollowing: stats.totalFollowing,
        uniquePeople: stats.uniquePeople,
        friendDups: stats.friendDups,
      },
      total: grouped.total,
      page: grouped.page,
      pageSize: grouped.pageSize,
      rows: grouped.rows,
      computedAt: grouped.computedAt,
      loadError: false,
    };
  } catch (error) {
    console.error('[admin/users] load failed', error);
    return { filters, accounts, stats: null, total: 0, page, pageSize: PAGE_SIZE, rows: [], computedAt: null, loadError: true };
  }
});

export const actions = {
  recalculate: defineHandler(async (c) => {
    await requirePageStaff(c, 'owner', 'admin');
    await Promise.all([computeDuplicatesStats({ forceRefresh: true }), computeUsersGrouped({ forceRefresh: true, pageSize: 1 })]);
  }),
};
