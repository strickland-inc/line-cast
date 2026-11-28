// /admin/chats（個別チャット）。左が会話の一覧、中央がメッセージと送信欄、右が友だちの詳細。データと action は index.server.ts。
// 新着は useChatPolling が数秒ごとに確かめ、変わったら loader を読み直す。
import '../../../src/styles/pages/crm.css';
import { Link, useRouter } from '@void/react';
import type { Href } from 'void/routes';
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  LinkButton,
  Notification,
  PageHeader,
} from '../../../src/ui';
import { FriendAvatar } from '../../../src/ui/crm/Avatar';
import { CHAT_MAX_LIMIT, CHAT_PAGE_SIZE, chatsHref, type ChatFilters, type ChatStatusFilter } from '../../../src/ui/crm/chatsQuery';
import { ChatThread } from '../../../src/ui/crm/ChatThread';
import { displayNameOf, formatCount, formatRelative, isoTime, messagePreview } from '../../../src/ui/crm/format';
import { FriendDetailPanel, type RichMenuState } from '../../../src/ui/crm/FriendDetailPanel';
import { useChatPolling } from '../../../src/ui/crm/useChatPolling';
import { useAdminShell } from '../../../src/ui/shell/useAdminShell';
import type { Props } from './index.server';

type ChatRow = NonNullable<Props['list']>[number];

const statusTabs: Array<{ value: ChatStatusFilter; label: string }> = [
  { value: '', label: '全て' },
  { value: 'unread', label: '未読' },
  { value: 'in_progress', label: '対応中' },
  { value: 'resolved', label: '解決済' },
];

function PollingNotice({ state, onResume }: { state: ReturnType<typeof useChatPolling>['state']; onResume: () => void }) {
  if (state === 'running') {
    return <p className="lc-crm-polling">新着は自動で表示します（5秒ごとに確認）。</p>;
  }
  const reason =
    state === 'hidden'
      ? '画面が非表示のため、自動更新を一時停止中です。'
      : state === 'idle'
        ? '5分間操作がなかったため、自動更新を一時停止中です。'
        : '新着を確かめられなかったため、自動更新を止めました。';
  return (
    <div className="lc-crm-polling lc-crm-polling--paused" role="status">
      <span>{reason}</span>
      <Button variant="tertiary" size="sm" icon="refresh" onClick={onResume}>
        再開
      </Button>
    </div>
  );
}

function ChatList({ rows, filters, selected }: { rows: ChatRow[]; filters: ChatFilters; selected: string }) {
  if (rows.length === 0) {
    return (
      <p className="lc-crm-empty-line lc-crm-chatlist__empty">
        {filters.unanswered ? '未対応の会話はありません。' : '会話はまだありません。'}
      </p>
    );
  }
  return (
    <ul className="lc-crm-chatlist" role="list">
      {rows.map((row) => {
        const active = row.friendId === selected;
        const unread = row.status === 'unread';
        const preview = row.lastMessageType
          ? messagePreview(row.lastMessageType, row.lastMessageContent)
          : '(まだメッセージなし)';
        return (
          <li key={row.friendId}>
            <Link
              href={chatsHref({ ...filters, friend: row.friendId, richMenu: false }) as Href}
              className={active ? 'lc-crm-chatlist__item lc-crm-chatlist__item--active' : 'lc-crm-chatlist__item'}
              aria-current={active ? 'true' : undefined}
              preserveScroll
            >
              <FriendAvatar name={row.friendName === '名前なし' ? null : row.friendName} pictureUrl={row.friendPictureUrl} size="sm" />
              <span className="lc-crm-chatlist__main">
                <span className={unread ? 'lc-crm-chatlist__name lc-crm-chatlist__name--unread' : 'lc-crm-chatlist__name'}>
                  {displayNameOf(row.friendName)}
                  {unread && <span className="lc-crm-chatlist__unread">未読</span>}
                </span>
                <span className="lc-crm-chatlist__preview">
                  {row.lastMessageDirection === 'outgoing' && <span className="lc-crm-chatlist__mine">送信：</span>}
                  {preview || '(まだメッセージなし)'}
                </span>
              </span>
              <time className="lc-crm-chatlist__time" dateTime={isoTime(row.lastMessageAt)}>
                {formatRelative(row.lastMessageAt)}
              </time>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function ChatsPage({ account, filters, list, hasMore, thread, versions, tags, richMenu }: Props) {
  const router = useRouter();
  const shell = useAdminShell();
  const selectedId = thread && 'detail' in thread ? thread.detail.friendId : '';
  const polling = useChatPolling(versions, selectedId || null);

  if (!account) {
    return (
      <div className="lc-stack">
        <PageHeader title="個別チャット" />
        <EmptyState
          title="LINE アカウントがありません"
          description="有効な LINE アカウントを登録すると、友だちとの会話がここに出ます。"
          action={<LinkButton href={'/admin/accounts' as Href}>LINE アカウントを登録する</LinkButton>}
        />
      </div>
    );
  }

  // 絞り込みで一覧に無い会話も、開いているなら一覧の先頭に差し込む
  let rows: ChatRow[] = list ?? [];
  if (thread && 'detail' in thread && !rows.some((r) => r.friendId === thread.detail.friendId)) {
    const d = thread.detail;
    const last = d.messages[d.messages.length - 1];
    rows = [
      {
        id: d.friendId,
        friendId: d.friendId,
        friendName: d.friendName,
        friendPictureUrl: d.friendPictureUrl,
        operatorId: d.operatorId,
        status: d.status,
        notes: d.notes,
        lastMessageAt: last?.createdAt ?? d.lastMessageAt,
        lastMessageContent: last?.messageType === 'text' ? last.content : null,
        lastMessageDirection: last?.direction ?? null,
        lastMessageType: last?.messageType ?? null,
        createdAt: d.createdAt,
        updatedAt: d.createdAt,
      },
      ...rows,
    ];
  }

  const index = rows.findIndex((r) => r.friendId === selectedId);
  const next = filters.unanswered && index >= 0 ? rows[index + 1] : undefined;
  const lastRow = list && list.length > 0 ? list[list.length - 1] : undefined;
  const unansweredCount = shell.unansweredCount;
  const listHref = chatsHref({ ...filters, friend: '', richMenu: false });
  const hasThread = Boolean(filters.friend);

  return (
    <div className="lc-stack lc-stack--sm">
      <PageHeader title="個別チャット" meta={<p>表示中の LINE アカウント：{account.name}</p>} />
      <PollingNotice state={polling.state} onResume={polling.resume} />
      <div className={hasThread ? 'lc-crm-chats lc-crm-chats--open' : 'lc-crm-chats'}>
        <section className="lc-crm-chats__list" aria-labelledby="chat-list-title">
          <h2 className="lc-crm-chats__heading" id="chat-list-title">
            会話の一覧
          </h2>
          <nav aria-label="対応状況で絞り込む" className="lc-crm-segments">
            {statusTabs.map((tab) => {
              const active = !filters.unanswered && filters.status === tab.value;
              if (filters.unanswered) {
                return (
                  <span key={tab.value} className="lc-crm-segments__item lc-crm-segments__item--disabled" aria-disabled="true">
                    {tab.label}
                  </span>
                );
              }
              return (
                <Link
                  key={tab.value}
                  href={chatsHref({ status: tab.value, friend: filters.friend }) as Href}
                  className={active ? 'lc-crm-segments__item lc-crm-segments__item--active' : 'lc-crm-segments__item'}
                  aria-current={active ? 'true' : undefined}
                  preserveScroll
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
          <Checkbox
            label={`未対応のみ${unansweredCount !== undefined ? `（${formatCount(unansweredCount)} 件）` : ''}`}
            checked={filters.unanswered}
            hint={filters.unanswered ? '状態での絞り込みは使えません。' : undefined}
            onChange={(e) =>
              void router.visit(chatsHref({ unanswered: e.target.checked, friend: filters.friend }) as Href, { preserveScroll: true })
            }
          />
          {list === null ? (
            <ErrorState title="チャットの読み込みに失敗しました" description="もう一度お試しください。" />
          ) : (
            <>
              <ChatList rows={rows} filters={filters} selected={selectedId} />
              {hasMore &&
                (filters.limit < CHAT_MAX_LIMIT ? (
                  <LinkButton
                    href={chatsHref({ ...filters, limit: filters.limit + CHAT_PAGE_SIZE, richMenu: false }) as Href}
                    variant="tertiary"
                    size="sm"
                  >
                    さらに読み込む
                  </LinkButton>
                ) : lastRow?.lastMessageAt ? (
                  <LinkButton
                    href={chatsHref({ ...filters, limit: CHAT_PAGE_SIZE, beforeAt: lastRow.lastMessageAt, beforeId: lastRow.friendId, richMenu: false }) as Href}
                    variant="tertiary"
                    size="sm"
                  >
                    もっと古い会話を見る
                  </LinkButton>
                ) : null)}
              {(filters.beforeAt || filters.beforeId) && (
                <LinkButton href={chatsHref({ status: filters.status, unanswered: filters.unanswered }) as Href} variant="tertiary" size="sm">
                  新しい会話に戻る
                </LinkButton>
              )}
            </>
          )}
        </section>

        <div className="lc-crm-chats__thread">
          {!thread ? (
            <EmptyState title="チャットを選択してください" description="左の一覧から会話を選ぶと、ここにメッセージが出ます。" icon="inbox" />
          ) : 'missing' in thread ? (
            thread.otherAccount ? (
              <ErrorState
                title="別の LINE アカウントの会話です"
                description={`この友だちは「${thread.otherAccount.name}」の友だちです。操作するアカウントを切り替えると開けます。`}
                action={
                  <form method="post" action="/admin/select-account">
                    <input type="hidden" name="accountId" value={thread.otherAccount.id} />
                    <input type="hidden" name="returnTo" value={chatsHref({ ...filters, richMenu: false })} />
                    <Button type="submit" variant="secondary" size="sm">
                      「{thread.otherAccount.name}」に切り替えて開く
                    </Button>
                  </form>
                }
              />
            ) : (
              <ErrorState
                title="会話が見つかりません"
                description="選択中の LINE アカウントの友だちではないか、削除されました。"
              />
            )
          ) : 'failed' in thread ? (
            <ErrorState title="チャット詳細の読み込みに失敗しました" description="しばらくしてから、もう一度お試しください。" />
          ) : (
            <ChatThread
              friendId={thread.detail.friendId}
              friendName={thread.detail.friendName === '名前なし' ? null : thread.detail.friendName}
              pictureUrl={thread.detail.friendPictureUrl}
              status={thread.detail.status}
              messages={thread.detail.messages}
              nextHref={next ? chatsHref({ ...filters, friend: next.friendId, richMenu: false }) : null}
              backHref={listHref}
            />
          )}
        </div>

        {thread && 'panel' in thread && (
          <aside className="lc-crm-chats__panel" aria-labelledby="chat-panel-title">
            <details className="lc-crm-chats__panel-toggle" open>
              <summary>
                <h2 className="lc-crm-chats__heading" id="chat-panel-title">
                  友だちの詳細
                </h2>
              </summary>
              <FriendDetailPanel
                panel={thread.panel}
                allTags={tags}
                actionPath="/admin/chats"
                headingLevel={3}
                notesEditable
                richMenu={richMenu as unknown as Promise<RichMenuState> | null}
                richMenuHref={chatsHref({ ...filters, richMenu: true })}
                profileActions={
                  <Link href={`/admin/friends/${encodeURIComponent(thread.panel.friend.id)}` as Href} className="lc-crm-more">
                    友だちの詳細画面へ
                  </Link>
                }
              />
            </details>
          </aside>
        )}
      </div>
      {thread && 'detail' in thread && thread.detail.messages.length >= 1000 && (
        <Notification type="info" title="古いメッセージは表示していません" announce="none">
          <p>新しい 1,000 件だけを表示しています。</p>
        </Notification>
      )}
    </div>
  );
}
