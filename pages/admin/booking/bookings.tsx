// /admin/booking/bookings。サロン予約の申込を、今日・今後・過去に分けて確認し、承認・拒否・完了などを付ける。
// 予約は日時の表（行の見出しが日時、列の見出しが項目）で出す。キーボードとスクリーンリーダーで読める。
import '../../../src/styles/pages/booking.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  LinkButton,
  PageHeader,
  StatCard,
  StatusBadge,
  type BadgeTone,
  type DataTableColumn,
} from '../../../src/ui';
import {
  CopyField,
  NoAccountState,
  PageNoticeBanner,
  formatJstDateTime,
  formatJstRange,
  formatYen,
  isoOf,
  usePageAction,
} from '../../../src/ui/booking';
import {
  ACTION_LABEL,
  PERIOD_OPTIONS,
  SORT_OPTIONS,
  STATUS_LABEL,
  STATUS_OPTIONS,
  actionsFor,
  isRecentlyReceived,
  notePreview,
  type BookingAction,
  type BookingRow,
  type BookingStatus,
  type PeriodFilter,
  type SortOrder,
  type StatusFilter,
  type TimeGroup,
} from '../../../src/ui/booking/booking-view';
import type { Props } from './bookings.server';

const STATUS_TONE: Record<BookingStatus, BadgeTone> = {
  requested: 'warning',
  confirmed: 'success',
  completed: 'info',
  cancelled: 'neutral',
  rejected: 'danger',
  expired: 'neutral',
  no_show: 'danger',
};

const GROUP_TITLE: Record<TimeGroup, string> = { today: '今日の予約', upcoming: '今後の予約', past: '過去の予約' };

type Filters = { period: PeriodFilter; status: StatusFilter; sort: SortOrder };

function hrefFor(filters: Filters): Href {
  const q = new URLSearchParams();
  if (filters.period !== 'today_onward') q.set('period', filters.period);
  if (filters.status !== 'all') q.set('status', filters.status);
  if (filters.sort !== 'starts') q.set('sort', filters.sort);
  const query = q.toString();
  return `/admin/booking/bookings${query ? `?${query}` : ''}` as Href;
}

function FilterLinks<T extends string>({
  label,
  options,
  current,
  href,
  counts,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  current: T;
  href: (value: T) => Href;
  counts?: Partial<Record<T, number>>;
}) {
  return (
    <nav className="lc-booking-filter" aria-label={label}>
      <span className="lc-booking-filter__label" aria-hidden="true">
        {label}
      </span>
      <ul className="lc-booking-filter__list" role="list">
        {options.map((o) => (
          <li key={o.value}>
            <Link
              href={href(o.value)}
              className="lc-booking-filter__link"
              aria-current={o.value === current ? 'true' : undefined}
              preserveScroll
            >
              {o.label}
              {counts && counts[o.value] !== undefined ? `（${counts[o.value]}）` : ''}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Note({ note }: { note: string | null }) {
  if (!note) return <span className="lc-text-muted">—</span>;
  const preview = notePreview(note);
  if (preview === note.trim()) return <span className="lc-booking-note">{note}</span>;
  return (
    <details className="lc-booking-note">
      <summary>
        {preview}
        <span className="lc-visually-hidden">（全文を開く）</span>
      </summary>
      <p className="lc-booking-note__full">{note}</p>
    </details>
  );
}

type Pending = { row: BookingRow; action: BookingAction } | null;

function customerName(row: BookingRow): string {
  return row.friend_name || '名前未取得';
}

export default function BookingsPage({ account, filters, view, formUrl, loadError, now }: Props) {
  const [pending, setPending] = useState<Pending>(null);
  const page = usePageAction();
  const nowDate = new Date(now);

  const columns: DataTableColumn<BookingRow>[] = [
    {
      key: 'starts',
      header: '日時',
      rowHeader: true,
      cell: (r) => (
        <span className="lc-booking-when">
          <time dateTime={isoOf(r.starts_at)}>{formatJstDateTime(r.starts_at)}</time>
          <span className="lc-text-muted">{formatJstRange(r.starts_at, r.ends_at)}</span>
        </span>
      ),
    },
    {
      key: 'customer',
      header: 'お客様',
      cell: (r) => (
        <span className="lc-booking-customer">
          {r.friend_name ? (
            <Link href={`/admin/chats?friend=${encodeURIComponent(r.friend_id)}` as Href}>{r.friend_name}</Link>
          ) : (
            <span>名前未取得</span>
          )}
          {isRecentlyReceived(r.requested_at, nowDate) && (
            <StatusBadge tone="info" icon="dot">
              NEW
            </StatusBadge>
          )}
        </span>
      ),
    },
    { key: 'status', header: '状態', cell: (r) => <StatusBadge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusBadge> },
    { key: 'menu', header: 'メニュー', cell: (r) => <span className="lc-nowrap">{r.menu_name || '—'}</span> },
    { key: 'staff', header: '担当', cell: (r) => <span className="lc-nowrap">{r.staff_name || '—'}</span> },
    { key: 'price', header: '料金', align: 'end', cell: (r) => <span className="lc-nowrap">{formatYen(r.price_at_booking) || '—'}</span> },
    {
      key: 'received',
      header: '受付',
      cell: (r) => (
        <time className="lc-nowrap" dateTime={isoOf(r.requested_at)}>
          {formatJstDateTime(r.requested_at)}
        </time>
      ),
    },
    { key: 'note', header: '要望', cell: (r) => <Note note={r.customer_note} /> },
    {
      key: 'actions',
      header: '操作',
      cell: (r) => {
        const list = actionsFor(r.status);
        if (list.length === 0) return <span className="lc-text-muted">操作なし</span>;
        return (
          <div className="lc-cluster lc-cluster--sm lc-booking-actions">
            {list.map((a) => (
              <Button
                key={a}
                size="sm"
                variant={a === 'approve' || a === 'complete' ? 'primary' : 'secondary'}
                onClick={() => setPending({ row: r, action: a })}
                aria-label={`${customerName(r)}さん ${formatJstDateTime(r.starts_at)} の予約を${ACTION_LABEL[a]}`}
              >
                {ACTION_LABEL[a]}
              </Button>
            ))}
          </div>
        );
      },
    },
  ];

  const table = (group: TimeGroup, rows: BookingRow[]) => (
    <DataTable
      caption={GROUP_TITLE[group]}
      hideCaption
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      empty={`${GROUP_TITLE[group]}はありません。`}
    />
  );

  const filtered = filters.period !== 'today_onward' || filters.status !== 'all' || filters.sort !== 'starts';
  const groupsToShow: TimeGroup[] =
    filters.period === 'today'
      ? ['today']
      : filters.period === 'upcoming'
        ? ['upcoming']
        : filters.period === 'past'
          ? ['past']
          : filters.period === 'today_onward'
            ? ['today', 'upcoming']
            : ['today', 'upcoming', 'past'];

  return (
    <div className="lc-stack">
      <PageHeader
        title="予約管理"
        description="サロン予約の申込を確認して、承認・拒否・完了などを付けます。日時は日本時間です。"
        meta={account ? `対象のアカウント: ${account.name}` : undefined}
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!account ? (
        <NoAccountState what="予約" />
      ) : (
        <>
          <Card title="お客様向けの予約フォーム">
            {formUrl ? (
              <CopyField
                label="予約フォームの URL"
                value={formUrl}
                hint="LINE のメッセージやリッチメニューに貼ると、お客様が予約できます。"
              />
            ) : (
              <p>
                予約フォームの URL を出すには、<Link href={'/admin/accounts' as Href}>LINE アカウント</Link>で LIFF ID を設定してください。
              </p>
            )}
          </Card>
          {loadError || !view ? (
            <ErrorState title="予約を読み込めませんでした" />
          ) : (
            <>
              <div className="lc-grid lc-booking-summary">
                <StatCard
                  label="要対応（未承認）"
                  value={view.counts.requested}
                  unit="件"
                  alert={view.counts.requested > 0}
                  link={{ href: hrefFor({ period: 'all', status: 'requested', sort: 'received' }), label: '未承認を受付順に見る' }}
                />
                <StatCard
                  label="今日"
                  value={view.counts.today}
                  unit="件"
                  link={{ href: hrefFor({ ...filters, period: 'today' }), label: '今日の予約を見る' }}
                />
                <StatCard
                  label="今後（明日以降）"
                  value={view.counts.upcoming}
                  unit="件"
                  link={{ href: hrefFor({ ...filters, period: 'upcoming' }), label: '今後の予約を見る' }}
                />
                <StatCard
                  label="過去"
                  value={view.counts.past}
                  unit="件"
                  link={{ href: hrefFor({ ...filters, period: 'past' }), label: '過去の予約を見る' }}
                />
              </div>
              <div className="lc-booking-filters">
                <FilterLinks
                  label="期間"
                  options={PERIOD_OPTIONS}
                  current={filters.period}
                  href={(period) => hrefFor({ ...filters, period })}
                />
                <FilterLinks
                  label="状態"
                  options={STATUS_OPTIONS}
                  current={filters.status}
                  counts={view.statusCounts}
                  href={(status) => hrefFor({ ...filters, status })}
                />
                <FilterLinks
                  label="並び順"
                  options={SORT_OPTIONS}
                  current={filters.sort}
                  href={(sort) => hrefFor({ ...filters, sort })}
                />
              </div>
              <p className="lc-booking-result" role="status">
                条件に合う予約は {view.total} 件です。
              </p>
              {view.total === 0 ? (
                <EmptyState
                  title="条件に合う予約はありません"
                  action={
                    filtered ? (
                      <LinkButton href={'/admin/booking/bookings' as Href}>絞り込みを解除</LinkButton>
                    ) : undefined
                  }
                />
              ) : (
                groupsToShow.map((group) => {
                  const rows = view.groups[group];
                  const title = `${GROUP_TITLE[group]}（${rows.length}件）`;
                  if (group === 'past' && filters.period === 'all') {
                    return (
                      <details key={group} className="lc-booking-past">
                        <summary>
                          <h2 className="lc-booking-past__title">{title}</h2>
                        </summary>
                        {table(group, rows)}
                      </details>
                    );
                  }
                  return (
                    <Card key={group} title={title}>
                      {table(group, rows)}
                    </Card>
                  );
                })
              )}
            </>
          )}
        </>
      )}
      <ConfirmDialog
        open={pending !== null}
        title={pending ? `予約を「${ACTION_LABEL[pending.action]}」しますか？` : ''}
        confirmLabel={pending ? `${ACTION_LABEL[pending.action]}する` : ''}
        danger={pending?.action === 'reject' || pending?.action === 'cancel' || pending?.action === 'no_show'}
        pending={page.pending === 'decide'}
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          if (!pending) return;
          await page.run('decide', '/admin/booking/bookings?decide', {
            data: { id: pending.row.id, action: pending.action },
            success: `${customerName(pending.row)}さんの予約を「${ACTION_LABEL[pending.action]}」にしました`,
          });
          setPending(null);
        }}
      >
        {pending && (
          <>
            <p>予約の状態を変更します。内容を確認して実行してください。</p>
            <dl className="lc-booking-confirm">
              <dt>お客様</dt>
              <dd>{customerName(pending.row)}</dd>
              <dt>日時</dt>
              <dd>{formatJstDateTime(pending.row.starts_at)}</dd>
              <dt>メニュー</dt>
              <dd>{pending.row.menu_name || '—'}</dd>
            </dl>
            {(pending.action === 'approve' || pending.action === 'reject') && (
              <p>お客様に LINE で結果をお知らせします。</p>
            )}
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
