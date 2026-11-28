// /admin/notifications。未対応インボックス。
// 全アカウント横断。30秒ごとの自動更新は loader の読み直し（画面が非表示か5分操作が無いと止める）。
import '../../../src/styles/pages/analytics.css';
import '../../../src/styles/pages/notifications.css';
import { useRef } from 'react';
import type { Href } from 'void/routes';
import { EmptyState, Notification, PageHeader, Pagination } from '../../../src/ui';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { InboxFilterBar } from '../../../src/ui/inbox/InboxFilterBar';
import { InboxList } from '../../../src/ui/inbox/InboxList';
import { InboxSummary } from '../../../src/ui/inbox/InboxSummary';
import { inboxHref, INBOX_PAGE_SIZE } from '../../../src/ui/inbox/inboxQuery';
import { PollingStatus } from '../../../src/ui/inbox/PollingStatus';
import { useInboxPolling } from '../../../src/ui/inbox/useInboxPolling';
import type { Props } from './index.server';

export default function NotificationsPage(props: Props) {
  const polling = useInboxPolling();
  // 更新に失敗したら、前回の内容を出し続けて、失敗したことを知らせる
  const lastGood = useRef(props);
  if (!props.loadFailed) lastGood.current = props;
  const hasPrevious = !lastGood.current.loadFailed;
  const stale = props.loadFailed && hasPrevious;
  const view = stale ? lastGood.current : props;
  const { filters } = view;
  const filtered = filters.q || filters.longWaitOnly || filters.account;
  const from = (filters.page - 1) * INBOX_PAGE_SIZE + 1;
  const to = from + view.rows.length - 1;

  return (
    <div className="lc-an-page">
      <PageHeader
        title="未対応"
        description="最新の受信メッセージに、人がまだ返事をしていない友だち。自動返信は返事に数えません。"
        meta="全アカウントをまとめて表示します。サイドバーで選んだアカウントでは絞りません。"
        actions={view.fetchedAt ? <p className="lc-inbox-fetched">最終更新 <time>{view.fetchedAt}</time></p> : undefined}
      />

      <PollingStatus state={polling.state} onResume={polling.resume} />
      <NavigationBusy label="更新中" />

      {stale && (
        <Notification type="error" title="最新データを取得できませんでした">
          <p>前回取得した内容を表示しています。しばらくして、自動で更新されるのを待つか、ページを読み込み直してください。</p>
        </Notification>
      )}

      {props.loadFailed && !hasPrevious ? (
        <LoadFailure title="未対応の一覧を読み込めませんでした" />
      ) : (
        <>
          <InboxSummary view={view} />
          <InboxFilterBar key={`${filters.q}|${filters.longWaitOnly}|${filters.account}`} filters={filters} accounts={view.accounts} />
          {view.capped && (
            <Notification type="warning" title="表示上限に到達しました">
              <p>未対応が2000件を超えています。2000件までを表示しています。名前やアカウントで絞り込んでください。</p>
            </Notification>
          )}
          {view.rows.length === 0 ? (
            <EmptyState
              title={filtered ? '条件に合う未対応はありません' : '未対応はありません'}
              description={filtered ? '絞り込みの条件を変えるか、クリアしてください。' : '返事待ちの友だちはいません。'}
              icon="inbox"
            />
          ) : (
            <section aria-labelledby="inbox-list-title" className="lc-inbox-section">
              <h2 id="inbox-list-title" className="lc-inbox-section__title">
                未対応の一覧
              </h2>
              <InboxList rows={view.rows} />
              <Pagination
                page={filters.page}
                totalPages={view.pageCount}
                hrefFor={(page) => inboxHref({ ...filters, page }) as Href}
                label="未対応のページ送り"
                summary={`${from}〜${to}件 / ${filtered ? `絞り込み${view.filteredTotal}件` : `全${view.filteredTotal}件`}`}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
