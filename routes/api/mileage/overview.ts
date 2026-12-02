import { defineHandler } from 'void';
import { ok, readLimitOffset } from '../../../src/server/http';
import { getMileageAdminOverview } from '../../../src/server/scoring';

export const GET = defineHandler(async (c) => {
  const { limit, offset } = readLimitOffset(c, { defaultLimit: 50, maxLimit: 100 });
  const data = await getMileageAdminOverview({
    accountId: c.req.query('accountId') || null,
    search: (c.req.query('search') ?? '').trim(),
    limit,
    offset,
  });
  return ok(c, data);
});
