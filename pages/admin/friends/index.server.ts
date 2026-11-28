// /admin/friends（友だちリスト）。選択中の LINE アカウントの友だちを、名前の検索・タグ・対応マーク・並び順で絞り、20件ずつ出す。
// 行の「タグ編集」で付け外しができる（役割は全員）。
import { defineHead, type InferProps } from 'void';
import { defineHandler } from 'void/handler';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { requirePageStaff } from '../../../src/server/auth/page';
import { addTagAction, removeTagAction } from '../../../src/server/crm/admin-actions';
import { listFriends } from '../../../src/server/crm/friends-list';
import { listAdminTags } from '../../../src/server/crm/tag-admin';
import { FRIENDS_PAGE_SIZE, readFriendFilters } from '../../../src/ui/crm/friendsQuery';

export const head = defineHead(() => ({ title: '友だちリスト' }));

export interface FriendRowView {
  id: string;
  lineUserId: string;
  displayName: string | null;
  pictureUrl: string | null;
  isFollowing: boolean;
  createdAt: string;
  refCode: string | null;
  metadata: Record<string, unknown>;
  chatStatus: 'unread' | 'in_progress' | 'resolved';
  firstTrackedLinkName: string | null;
  latestIncomingMessage: { content: string; messageType: string; createdAt: string } | null;
  activeScenario: { name: string; status: string } | null;
  tags: Array<{ id: string; name: string; color: string }>;
}

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const filters = readFriendFilters(new URL(c.req.url));
  const account = await readSelectedAccount(c);
  // タグの候補はアカウントで絞らない（タグは全アカウント共通）。読めなくても一覧は出す
  const tags = await listAdminTags(false).catch((error: unknown) => {
    console.error('[admin-friends] tags failed', error);
    return [];
  });
  const tagOptions = tags.map((t) => ({ id: t.id, name: t.name, color: t.color }));
  if (!account) return { account: null, filters, tags: tagOptions, list: null, failed: false };
  try {
    const list = await listFriends({
      limit: FRIENDS_PAGE_SIZE,
      offset: (filters.page - 1) * FRIENDS_PAGE_SIZE,
      tagId: filters.tagId || undefined,
      lineAccountId: account.id,
      search: filters.search || undefined,
      includeTags: true,
      includeChatStatus: true,
      sort: filters.sort,
      unhandledOnly: filters.handled === 'unhandled',
      metadata: [],
    });
    return {
      account: { id: account.id, name: account.name },
      filters,
      tags: tagOptions,
      list: { ...list, items: list.items as FriendRowView[] },
      failed: false,
    };
  } catch (error) {
    console.error('[admin-friends] list failed', error);
    return { account: { id: account.id, name: account.name }, filters, tags: tagOptions, list: null, failed: true };
  }
});

export const actions = {
  addTag: addTagAction,
  removeTag: removeTagAction,
};
