// POST /api/line-accounts/:id/follower-import/step（owner・admin）。取り込みを 1 段進める。cron では進まない
import { defineHandler } from 'void';
import { processFollowerImportStep, requireLineAccount } from '../../../../../src/server/accounts';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { LineClient } from '../../../../../src/server/line';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  return ok(c, await processFollowerImportStep(new LineClient(account.channelAccessToken), account.id));
});
