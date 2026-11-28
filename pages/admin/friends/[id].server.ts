// /admin/friends/:id（友だちの詳細）。プロフィール、マイル、対応状況、メモ、タグ（付け外しできる）、友だち情報、フォーム回答。
// 選択中の LINE アカウントの友だちだけを出す（アカウントの無い古い行を含む）。リッチメニューは ?richMenu=1 のときだけ LINE から読む。
import { HTTPException } from 'hono/http-exception';
import { defineHead, defer, type InferProps } from 'void';
import { defineHandler } from 'void/handler';
import type { PageParams } from 'void/routes';
import { readSelectedAccountId } from '../../../src/server/admin-shell';
import { requirePageStaff } from '../../../src/server/auth/page';
import { addTagAction, removeTagAction } from '../../../src/server/crm/admin-actions';
import { friendInAccount, loadFriendPanel, loadFriendRichMenu } from '../../../src/server/crm/admin-views';
import { listAdminTags } from '../../../src/server/crm/tag-admin';

export const head = defineHead(() => ({ title: '友だちの詳細' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const { id } = c.req.param() as PageParams<'/admin/friends/[id]'>;
  const friend = await friendInAccount(id, await readSelectedAccountId(c));
  if (!friend) throw new HTTPException(404, { message: '友だちが見つかりません。' });
  const [panel, tags] = await Promise.all([loadFriendPanel(friend.id), listAdminTags(false).catch(() => [])]);
  const richMenuRequested = c.req.query('richMenu') === '1';
  return {
    panel,
    tags: tags.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    richMenu: richMenuRequested ? defer(() => loadFriendRichMenu(friend.id)) : null,
  };
});

export const actions = {
  addTag: addTagAction,
  removeTag: removeTagAction,
};
