import { defineHandler } from 'void';
import { detectFollowerImportCapability, requireLineAccount } from '../../../../../src/server/accounts';
import { requireRole } from '../../../../../src/server/auth';
import { fail, ok } from '../../../../../src/server/http';
import { LineClient } from '../../../../../src/server/line';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  try {
    return ok(c, await detectFollowerImportCapability(new LineClient(account.channelAccessToken), account.id));
  } catch (err) {
    console.error('follower import capability detection error:', err instanceof Error ? err.message : err);
    return fail(c, 502, '利用可否の確認に失敗しました');
  }
});
