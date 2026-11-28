// GET /admin/chats/updates?friend=<id>。個別チャットの画面が数秒ごとに呼ぶ、新着の確認（管理画面の cookie で認証）。
// 返すのは版の文字列だけ（{ list, thread }）。画面は loader が返した版と比べ、違えば loader を読み直す。
// 中身（メッセージ）は返さないので、読み取りは小さく保てる。未ログインは 401、選択中のアカウントが無ければ 404。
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
