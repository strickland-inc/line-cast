// POST /api/line-accounts/:id/follower-import/start（owner・admin）。取り込みを開始状態にする。完了済みならそのまま返す
import { defineHandler } from 'void';
import { FollowerImportUnavailableError, requireLineAccount, startFollowerImport } from '../../../../../src/server/accounts';
import { requireRole } from '../../../../../src/server/auth';
import { fail, ok } from '../../../../../src/server/http';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const account = await requireLineAccount(c.req.param('id')!);
  try {
    return ok(c, await startFollowerImport(account.id));
  } catch (err) {
    if (err instanceof FollowerImportUnavailableError) {
      return fail(c, 409, 'このアカウントでは既存友だち取得を利用できません');
    }
    throw err;
  }
});
