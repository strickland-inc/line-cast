import { defineHandler } from 'void';
import { processFollowerImportStep, requireLineAccount } from '../../../../../src/server/accounts';
import { requireRole } from '../../../../../src/server/auth';
import { ok } from '../../../../../src/server/http';
import { LineClient } from '../../../../../src/server/line';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  return ok(c, await processFollowerImportStep(new LineClient(account.channelAccessToken), account.id));
});
