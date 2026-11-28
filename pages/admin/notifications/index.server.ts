// /admin/notifications。名前は通知だが、中身は「未対応インボックス」（最新の受信メッセージに人間がまだ返していない友だち）。
// 全員が見られる。サイドバーで選んだアカウントでは絞らず、全アカウント横断で出す。
// 絞り込み（名前、1時間以上のみ、アカウント）とページ（50件ごと）は URL の query。30秒ごとの自動更新は画面が loader を動かし直す。
import { defineHandler, defineHead, type InferProps } from 'void';
import { loadSafely } from '../../../src/server/analytics/page';
import { requirePageStaff } from '../../../src/server/auth/page';
import { loadInbox, type InboxView } from '../../../src/server/inbound/inbox-views';
import { EMPTY_INBOX_FILTERS, parseInboxFilters } from '../../../src/ui/inbox/inboxQuery';

export const head = defineHead(() => ({ title: '未対応' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const filters = parseInboxFilters((name) => c.req.query(name));
  const empty: InboxView = {
    total: 0,
    oldestWaitMinutes: null,
    byAccount: [],
    accounts: [],
    filters: EMPTY_INBOX_FILTERS,
    filteredTotal: 0,
    pageCount: 1,
    rows: [],
    capped: false,
    fetchedAt: '',
  };
  const { data, loadFailed } = await loadSafely('notifications', () => loadInbox(filters), { ...empty, filters });
  return { ...data, loadFailed };
});
