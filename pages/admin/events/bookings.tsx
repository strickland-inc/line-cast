// /admin/events/bookings?id=。1つのイベントの予約を状態ごとに見て、承認・拒否・出欠・キャンセルを付ける。
import '../../../src/styles/pages/booking.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  LinkButton,
  PageHeader,
  StatusBadge,
  Textarea,
  type BadgeTone,
  type DataTableColumn,
} from '../../../src/ui';
import { NoAccountState, PageNoticeBanner, formatJstDateTime, formatJstRange, isoOf, usePageAction } from '../../../src/ui/booking';
import { BOOKING_STATUS_LABEL, BOOKING_STATUS_TABS, type EventBookingRow, type EventBookingStatus } from '../../../src/ui/booking/event-model';
import type { Props } from './bookings.server';

const STATUS_TONE: Record<EventBookingStatus, BadgeTone> = {
  requested: 'warning',
  confirmed: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
  attended: 'info',
  no_show: 'danger',
};

function friendName(b: EventBookingRow): string {
  return b.friend_display_name || `名前未取得（${b.friend_id.slice(0, 8)}）`;
}

export default function EventBookingsPage({ id, status, account, event, bookings, accountNames, loadError, notFound }: Props) {
  const page = usePageAction();
  const [rejecting, setRejecting] = useState<EventBookingRow | null>(null);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState<EventBookingRow | null>(null);
  const eventName = event?.name ?? 'イベント';
  const statusLabel = BOOKING_STATUS_TABS.find((t) => t.value === status)?.label ?? '';

  const columns: DataTableColumn<EventBookingRow>[] = [
    { key: 'friend', header: '友だち', rowHeader: true, cell: friendName },
    { key: 'account', header: '経由のアカウント', cell: (b) => accountNames[b.line_account_id] ?? b.line_account_id },
    {
      key: 'slot',
      header: '予約枠の日時',
      cell: (b) => (
        <>
          <time dateTime={isoOf(b.slot_starts_at)}>{formatJstDateTime(b.slot_starts_at).replace(/ \d{2}:\d{2}$/, '')}</time>{' '}
          {formatJstRange(b.slot_starts_at, b.slot_ends_at)}
        </>
      ),
    },
    { key: 'status', header: '状態', cell: (b) => <StatusBadge tone={STATUS_TONE[b.status]}>{BOOKING_STATUS_LABEL[b.status] ?? b.status}</StatusBadge> },
    { key: 'requested', header: '受付日時', cell: (b) => <time dateTime={isoOf(b.requested_at)}>{formatJstDateTime(b.requested_at)}</time> },
    {
      key: 'actions',
      header: '操作',
      cell: (b) => {
        const who = friendName(b);
        const run = (key: string, url: string, data: Record<string, unknown>, success: string) =>
          page.run(`${key}:${b.id}`, url, { data: { bookingId: b.id, ...data }, success });
        return (
          <div className="lc-cluster lc-cluster--sm">
            {b.status === 'requested' && (
              <>
                <Button
                  size="sm"
                  loading={page.pending === `confirm:${b.id}`}
                  aria-label={`${who}の予約を承認`}
                  onClick={() => run('confirm', '/admin/events/bookings?decide', { decision: 'confirm' }, `${who}の予約を承認しました`)}
                >
                  承認
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`${who}の予約を拒否`}
                  onClick={() => {
                    setReason('');
                    setRejecting(b);
                  }}
                >
                  拒否
                </Button>
              </>
            )}
            {b.status === 'confirmed' && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={page.pending === `attended:${b.id}`}
                  aria-label={`${who}を参加済にする`}
                  onClick={() => run('attended', '/admin/events/bookings?attendance', { status: 'attended' }, `${who}を参加済にしました`)}
                >
                  参加済
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={page.pending === `no_show:${b.id}`}
                  aria-label={`${who}を無断にする`}
                  onClick={() => run('no_show', '/admin/events/bookings?attendance', { status: 'no_show' }, `${who}を無断にしました`)}
                >
                  無断
                </Button>
              </>
            )}
            {(b.status === 'requested' || b.status === 'confirmed') && (
              <Button size="sm" variant="tertiary" aria-label={`${who}の予約をキャンセル`} onClick={() => setCancelling(b)}>
                キャンセル
              </Button>
            )}
            {b.status !== 'requested' && b.status !== 'confirmed' && <span className="lc-text-muted">操作なし</span>}
          </div>
        );
      },
    },
  ];

  return (
    <div className="lc-stack">
      <PageHeader
        title={`${eventName}の予約`}
        breadcrumbs={[
          { label: 'イベント予約', href: '/admin/events' },
          ...(event ? [{ label: event.name, href: `/admin/events/edit?id=${encodeURIComponent(event.id)}` as Href }] : []),
          { label: '予約の管理' },
        ]}
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!id ? (
        <EmptyState title="イベントが指定されていません" description="イベントの一覧から開いてください。" action={<LinkButton href="/admin/events">イベントの一覧へ</LinkButton>} />
      ) : !account ? (
        <NoAccountState what="予約" />
      ) : notFound ? (
        <EmptyState title="イベントが見つかりません" description="削除されたか、選択中のアカウントのイベントではありません。" action={<LinkButton href="/admin/events">イベントの一覧へ</LinkButton>} />
      ) : loadError ? (
        <ErrorState title="予約を読み込めませんでした" />
      ) : (
        <>
          <nav aria-label="予約の状態で絞り込む">
            <ul className="lc-event-filter" role="list">
              {BOOKING_STATUS_TABS.map((t) => (
                <li key={t.value}>
                  <Link
                    className="lc-event-filter__link"
                    href={`/admin/events/bookings?id=${encodeURIComponent(id)}&status=${t.value}` as Href}
                    aria-current={t.value === status ? 'page' : undefined}
                    preserveScroll
                  >
                    {t.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <DataTable
            caption={`${statusLabel}の予約（${bookings.length}件）`}
            columns={columns}
            rows={bookings}
            rowKey={(b) => b.id}
            empty="該当する予約はありません。"
          />
        </>
      )}
      <Dialog
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="予約を拒否しますか？"
        description="友だちには決まった文で拒否を知らせます。理由は運営の内部メモにだけ残ります。"
        actions={
          <>
            <Button variant="secondary" onClick={() => setRejecting(null)}>
              キャンセル
            </Button>
            <Button
              variant="danger"
              loading={rejecting ? page.pending === `reject:${rejecting.id}` : false}
              onClick={async () => {
                if (!rejecting) return;
                const who = friendName(rejecting);
                await page.run(`reject:${rejecting.id}`, '/admin/events/bookings?decide', {
                  data: { bookingId: rejecting.id, decision: 'reject', reason },
                  success: `${who}の予約を拒否しました`,
                });
                setRejecting(null);
              }}
            >
              拒否する
            </Button>
          </>
        }
      >
        <Textarea label="拒否の理由（任意・運営の内部メモ）" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Dialog>
      <ConfirmDialog
        open={cancelling !== null}
        title="運営側でキャンセルしますか？"
        confirmLabel="キャンセルする"
        cancelLabel="戻る"
        danger
        pending={cancelling ? page.pending === `cancel:${cancelling.id}` : false}
        onCancel={() => setCancelling(null)}
        onConfirm={async () => {
          if (!cancelling) return;
          const who = friendName(cancelling);
          await page.run(`cancel:${cancelling.id}`, '/admin/events/bookings?cancel', {
            data: { bookingId: cancelling.id },
            success: `${who}の予約をキャンセルしました`,
          });
          setCancelling(null);
        }}
      >
        <p>{cancelling ? friendName(cancelling) : ''}の予約をキャンセルし、友だちへ LINE で知らせます。</p>
      </ConfirmDialog>
    </div>
  );
}
