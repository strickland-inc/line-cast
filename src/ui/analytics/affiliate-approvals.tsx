// /admin/affiliates?tab=approvals。アフィリエイトに帰属した CV の承認と却下（owner・admin だけ）。
import { useState } from 'react';
import type { Props } from '../../../pages/admin/affiliates/index.server';
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { EmptyState, Notification, StatusBadge } from '../feedback';
import { formatDateTime, formatYen, machineDateTime, shortId } from './format';
import { FilterLinks } from './QueryForm';
import { useServerAction } from './useServerAction';

type Approval = Props['approvals'][number];

const STATUS_ITEMS = [
  { value: 'pending', label: '承認待ち' },
  { value: 'approved', label: '承認済み' },
  { value: 'rejected', label: '却下済み' },
];

const EMPTY_TEXT: Record<string, string> = {
  pending: '承認待ちの成果がありません',
  approved: '承認済みの成果がありません',
  rejected: '却下済みの成果がありません',
};

export function ApprovalsTab({ approvals, status, canManage }: Pick<Props, 'approvals' | 'status' | 'canManage'>) {
  const decide = useServerAction();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (row: Approval, next: 'approved' | 'rejected') => {
    setBusyId(row.eventId);
    setNotice(null);
    const ok = await decide.run('/admin/affiliates?decide', { eventId: row.eventId, status: next });
    setBusyId(null);
    if (ok) setNotice(`${row.friendName ?? '名前なし'}さんの成果を${next === 'approved' ? '承認' : '却下'}しました。`);
  };

  const columns: DataTableColumn<Approval>[] = [
    {
      key: 'createdAt',
      header: '日時',
      cell: (r) => (
        <time className="lc-an-nowrap" dateTime={machineDateTime(r.createdAt)}>
          {formatDateTime(r.createdAt)}
        </time>
      ),
    },
    {
      key: 'friend',
      header: '友だち',
      rowHeader: true,
      cell: (r) => (
        <span className="lc-an-aff-who">
          <span>{r.friendName ?? '（名前なし）'}</span>
          <span className="lc-an-mono lc-text-muted">{shortId(r.friendId)}</span>
        </span>
      ),
    },
    { key: 'affiliateName', header: 'アフィリエイター', cell: (r) => r.affiliateName ?? '—' },
    { key: 'offerName', header: '案件', cell: (r) => r.offerName ?? '—' },
    { key: 'point', header: 'CVポイント', cell: (r) => r.conversionPointName ?? '—' },
    { key: 'value', header: '金額', align: 'end', cell: (r) => <span className="lc-an-num">{(r.value == null ? '—' : formatYen(r.value))}</span> },
    {
      key: 'flag',
      header: 'フラグ',
      cell: (r) => (r.duplicateFlag ? <StatusBadge tone="warning">重複の疑い</StatusBadge> : '—'),
    },
    ...(status === 'pending' && canManage
      ? [
          {
            key: 'actions',
            header: '操作',
            cell: (r: Approval) => (
              <div className="lc-an-row-actions">
                <Button
                  size="sm"
                  loading={decide.pending && busyId === r.eventId}
                  onClick={() => void run(r, 'approved')}
                  aria-label={`${r.friendName ?? '名前なし'}さんの成果を承認`}
                >
                  承認
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={decide.pending && busyId === r.eventId}
                  onClick={() => void run(r, 'rejected')}
                  aria-label={`${r.friendName ?? '名前なし'}さんの成果を却下`}
                >
                  却下
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <section className="lc-an-section" aria-labelledby="aff-approvals-title">
      <h2 className="lc-an-section__title" id="aff-approvals-title">
        成果承認
      </h2>
      <FilterLinks label="成果の状態" param="status" items={STATUS_ITEMS} current={status} defaultValue="pending" />
      {status === 'pending' && !canManage && (
        <p className="lc-text-muted">承認と却下は、オーナーか管理者の役割で行えます。</p>
      )}
      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}
      {decide.error && (
        <Notification type="error" title="操作を完了できませんでした" onDismiss={decide.reset}>
          <p>{decide.error}</p>
        </Notification>
      )}
      {approvals.length === 0 ? (
        <EmptyState title={EMPTY_TEXT[status] ?? EMPTY_TEXT.pending} headingLevel={3} />
      ) : (
        <>
          <DataTable
            caption={`${STATUS_ITEMS.find((s) => s.value === status)?.label}の成果（${approvals.length}件）`}
            columns={columns}
            rows={approvals}
            rowKey={(r) => r.eventId}
            rowClassName={(r) => (r.duplicateFlag ? 'lc-an-aff-row--dup' : undefined)}
          />
          {approvals.length >= 200 && (
            <p className="lc-text-muted">新しい順に200件まで表示しています。</p>
          )}
        </>
      )}
    </section>
  );
}
