// GET /api/conversions/approvals（status 既定 pending、limit 1〜500 既定 200）
import { defineHandler } from 'void';
import { getConversionApprovalQueue, type ApprovalStatus } from '../../../src/server/affiliates';
import { fail, ok, readLimitOffset } from '../../../src/server/http';

const STATUSES: readonly string[] = ['pending', 'approved', 'rejected'];

export const GET = defineHandler(async (c) => {
  const status = c.req.query('status') ?? 'pending';
  if (!STATUSES.includes(status)) return fail(c, 400, 'status must be pending, approved, or rejected');
  const { limit, offset } = readLimitOffset(c, { defaultLimit: 200, maxLimit: 500 });
  return ok(c, await getConversionApprovalQueue({ status: status as ApprovalStatus, limit, offset }));
});
