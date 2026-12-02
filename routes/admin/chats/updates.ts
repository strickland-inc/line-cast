import { defineHandler } from 'void';
import { currentAdminStaff, readSelectedAccountId } from '../../../src/server/admin-shell';
import { chatVersions, friendInAccount } from '../../../src/server/crm/admin-views';

export const GET = defineHandler(async (c) => {
  c.header('Cache-Control', 'no-store');
  if (!(await currentAdminStaff(c))) return c.json({ success: false, error: 'Unauthorized' }, 401);
  const accountId = await readSelectedAccountId(c);
  if (!accountId) return c.json({ success: false, error: 'LINE account not selected' }, 404);
  const requested = (c.req.query('friend') ?? '').slice(0, 100);
  const friend = requested ? await friendInAccount(requested, accountId) : null;
  return c.json({ success: true, data: await chatVersions(accountId, friend?.id ?? null) });
});
