// /admin/friends（友だちリスト）。条件は URL の query（search、tagId、handled、sort、page）。データは index.server.ts。
import '../../../src/styles/pages/crm.css';
import { Link, useNavigation, useRouter } from '@void/react';
import { useEffect, useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  LinkButton,
  LoadingState,
  PageHeader,
  Pagination,
  Select,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { FriendAvatar } from '../../../src/ui/crm/Avatar';
import { ChatStatusBadge } from '../../../src/ui/crm/ChatStatusBadge';
import { displayNameOf, formatCount, formatDate, formatDateTime, isoTime, messagePreview } from '../../../src/ui/crm/format';
import { FRIENDS_PAGE_SIZE, friendsHref, type FriendFilters } from '../../../src/ui/crm/friendsQuery';
import { TagChip } from '../../../src/ui/crm/TagChip';
import { TagEditor, type TagOption } from '../../../src/ui/crm/TagEditor';
import type { FriendRowView, Props } from './index.server';

const scenarioStatus: Record<string, string> = { active: '配信中', delivering: '配信処理中' };

function igSource(metadata: Record<string, unknown>): string | null {
  const name = metadata.ig_account_username ?? metadata.ig_account_id;
  return typeof name === 'string' || typeof name === 'number' ? String(name) : null;
}

function FriendInfo({ friend }: { friend: FriendRowView }) {
  const ig = igSource(friend.metadata ?? {});
  const hasAny = friend.tags.length > 0 || friend.firstTrackedLinkName || friend.refCode || ig;
  if (!hasAny) return <span className="lc-text-muted">—</span>;
  return (
    <div className="lc-stack lc-stack--sm lc-crm-cell-stack">
      {friend.tags.length > 0 && (
        <ul className="lc-crm-tags" role="list" aria-label="タグ">
          {friend.tags.map((t) => (
            <li key={t.id}>
              <TagChip name={t.name} color={t.color} />
            </li>
          ))}
        </ul>
      )}
      {friend.firstTrackedLinkName ? (
        <span>ASP_LP名：{friend.firstTrackedLinkName}</span>
      ) : friend.refCode ? (
        <span>流入：{friend.refCode}</span>
      ) : null}
      {ig && <span>IG流入：{ig}</span>}
    </div>
  );
}

function Filters({ filters, tags }: { filters: FriendFilters; tags: TagOption[] }) {
  const router = useRouter();
  const [search, setSearch] = useState(filters.search);
  useEffect(() => setSearch(filters.search), [filters.search]);
  const go = (next: Partial<FriendFilters>) => {
    void router.visit(friendsHref({ ...filters, ...next, page: 1 }) as Href, { preserveScroll: true });
  };
  return (
    <div className="lc-crm-filters" role="search" aria-label="友だちの絞り込み">
      <form
        className="lc-crm-inline-form lc-crm-filters__search"
        onSubmit={(event) => {
          event.preventDefault();
          go({ search: search.trim() });
        }}
      >
        <TextField
          label="名前で検索"
          type="search"
          size="sm"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            if (e.target.value === '' && filters.search) go({ search: '' });
          }}
        />
        <Button type="submit" variant="secondary" size="sm" icon="search">
          検索
        </Button>
      </form>
      <Select
        label="並び順"
        size="sm"
        value={filters.sort}
        options={[
          { value: 'recent', label: '友だち追加の新しい順' },
          { value: 'oldest', label: '友だち追加の古い順' },
        ]}
        onChange={(e) => go({ sort: e.target.value === 'oldest' ? 'oldest' : 'recent' })}
      />
      <Select
        label="タグ"
        size="sm"
        value={filters.tagId}
        options={[{ value: '', label: 'すべて' }, ...tags.map((t) => ({ value: t.id, label: t.name }))]}
        onChange={(e) => go({ tagId: e.target.value })}
      />
      <Select
        label="対応マーク"
        size="sm"
        value={filters.handled}
        options={[
          { value: 'all', label: 'すべて' },
          { value: 'unhandled', label: '未対応のみ' },
        ]}
        onChange={(e) => go({ handled: e.target.value === 'unhandled' ? 'unhandled' : 'all' })}
      />
    </div>
  );
}

function PageJump({ filters, totalPages }: { filters: FriendFilters; totalPages: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(filters.page));
  const [error, setError] = useState<string | undefined>();
  useEffect(() => setValue(String(filters.page)), [filters.page]);
  return (
    <form
      className="lc-crm-inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        const n = Number.parseInt(value, 10);
        if (!Number.isInteger(n) || n < 1 || n > totalPages) {
          setError(`1 から ${totalPages} までの数を入れてください。`);
          return;
        }
        setError(undefined);
        void router.visit(friendsHref({ ...filters, page: n }) as Href);
      }}
    >
      <TextField
        label="ページ番号"
        type="number"
        inputMode="numeric"
        min={1}
        max={totalPages}
        size="sm"
        width={6}
        value={value}
        error={error}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button type="submit" variant="tertiary" size="sm">
        移動
      </Button>
    </form>
  );
}

export default function FriendsPage({ account, filters, tags, list, failed }: Props) {
  const navigation = useNavigation();
  const [editing, setEditing] = useState<FriendRowView | null>(null);
  const loading = navigation.state === 'loading' && navigation.location?.pathname === '/admin/friends';

  // 一覧を読み直したら、開いているタグ編集の中身も新しい行に差し替える
  const editingRow = editing ? (list?.items.find((f) => f.id === editing.id) ?? editing) : null;

  const header = (
    <PageHeader
      title="友だちリスト"
      description="友だちの検索や、詳細情報の確認ができます。"
      meta={account ? <p>表示中の LINE アカウント：{account.name}</p> : undefined}
    />
  );

  if (!account) {
    return (
      <div className="lc-stack">
        {header}
        <EmptyState
          title="LINE アカウントがありません"
          description="有効な LINE アカウントを登録すると、友だちがここに出ます。"
          action={<LinkButton href={'/admin/accounts' as Href}>LINE アカウントを登録する</LinkButton>}
        />
      </div>
    );
  }

  const columns: DataTableColumn<FriendRowView>[] = [
    { key: 'mark', header: '対応マーク', cell: (f) => <ChatStatusBadge status={f.chatStatus} variant="mark" />, width: '9rem' },
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (f) => (
        <div className="lc-crm-person">
          <FriendAvatar name={f.displayName} pictureUrl={f.pictureUrl} size="sm" />
          <div className="lc-crm-person__text">
            <Link href={`/admin/chats?friend=${encodeURIComponent(f.id)}` as Href} className="lc-crm-person__name">
              {displayNameOf(f.displayName)}
              <span className="lc-visually-hidden">のチャットを開く</span>
            </Link>
            <span className="lc-crm-person__meta">登録: {formatDate(f.createdAt)}</span>
            {!f.isFollowing && <span className="lc-crm-person__meta lc-crm-blocked">ブロック / 退会</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'scenario',
      header: 'シナリオ',
      cell: (f) =>
        f.activeScenario ? (
          <div className="lc-crm-cell-stack">
            <span>{f.activeScenario.name}</span>
            <span className="lc-crm-person__meta">{scenarioStatus[f.activeScenario.status] ?? f.activeScenario.status}</span>
          </div>
        ) : (
          <span className="lc-text-muted">停止中</span>
        ),
    },
    {
      key: 'incoming',
      header: '受信メッセージ',
      cell: (f) =>
        f.latestIncomingMessage ? (
          <div className="lc-crm-cell-stack">
            <span className="lc-crm-clamp">{messagePreview(f.latestIncomingMessage.messageType, f.latestIncomingMessage.content)}</span>
            <time className="lc-crm-person__meta" dateTime={isoTime(f.latestIncomingMessage.createdAt)}>
              {formatDateTime(f.latestIncomingMessage.createdAt)}
            </time>
          </div>
        ) : (
          <span className="lc-text-muted">受信なし</span>
        ),
    },
    { key: 'info', header: 'タグ・友だち情報', cell: (f) => <FriendInfo friend={f} /> },
    {
      key: 'actions',
      header: '操作',
      cell: (f) => (
        <div className="lc-crm-cell-actions">
          <Button variant="secondary" size="sm" icon="edit" onClick={() => setEditing(f)}>
            タグ編集<span className="lc-visually-hidden">（{displayNameOf(f.displayName)}）</span>
          </Button>
          <Link href={`/admin/friends/${encodeURIComponent(f.id)}` as Href} className="lc-crm-more">
            詳細<span className="lc-visually-hidden">（{displayNameOf(f.displayName)}）</span>
          </Link>
        </div>
      ),
    },
  ];

  const total = list?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / FRIENDS_PAGE_SIZE));
  const start = total === 0 ? 0 : (filters.page - 1) * FRIENDS_PAGE_SIZE + 1;
  const end = Math.min(total, filters.page * FRIENDS_PAGE_SIZE);

  return (
    <div className="lc-stack">
      {header}
      <Filters filters={filters} tags={tags} />
      {failed ? (
        <ErrorState title="友だちを読み込めませんでした" description="しばらくしてから、もう一度読み込んでください。" />
      ) : loading ? (
        <LoadingState label="友だちを読み込み中" />
      ) : (
        <>
          <p className="lc-crm-count" role="status">
            {formatCount(total)} 件
          </p>
          {list && list.items.length > 0 ? (
            <DataTable
              caption="友だちの一覧"
              hideCaption
              columns={columns}
              rows={list.items}
              rowKey={(f) => f.id}
              className="lc-crm-friends-table"
            />
          ) : (
            <EmptyState title="友だちが見つかりません" description="検索条件や絞り込みを変更してお試しください。" icon="search" />
          )}
          {total > FRIENDS_PAGE_SIZE && (
            <div className="lc-crm-paging">
              <Pagination
                page={filters.page}
                totalPages={totalPages}
                hrefFor={(p) => friendsHref({ ...filters, page: p }) as Href}
                label="友だちの一覧のページ"
                summary={`${formatCount(start)}–${formatCount(end)}件 / 全${formatCount(total)}件`}
              />
              <PageJump filters={filters} totalPages={totalPages} />
            </div>
          )}
        </>
      )}
      <Dialog
        open={editingRow !== null}
        onClose={() => setEditing(null)}
        title={editingRow ? `${displayNameOf(editingRow.displayName)}さんのタグ` : 'タグ編集'}
        actions={
          <Button variant="secondary" onClick={() => setEditing(null)}>
            閉じる
          </Button>
        }
      >
        {editingRow && (
          <div className="lc-stack lc-stack--sm">
            <TextField
              label="LINE ユーザー ID"
              value={editingRow.lineUserId}
              readOnly
              size="sm"
              onFocus={(e) => e.currentTarget.select()}
              hint="選ぶと全体が選択されます。"
            />
            <TagEditor
              friendId={editingRow.id}
              friendName={displayNameOf(editingRow.displayName)}
              tags={editingRow.tags}
              allTags={tags}
              actionPath="/admin/friends"
              headingLevel={3}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
