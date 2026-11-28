// 一斉配信の一覧。タブ（全部・単アカ配信・複アカ重複除外）は URL の ?tab= を切り替えるリンクで、現在のものに aria-current を付ける。
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import type { Props } from '../../../../pages/admin/broadcasts/index.server';
import { Button } from '../../Button';
import { ConfirmDialog } from '../../Dialog';
import { DataTable } from '../../DataTable';
import { EmptyState, StatusBadge } from '../../feedback';
import { PageHeader } from '../../layout';
import { AccountScope } from '../AccountScope';
import { formatDateTime, formatNumber, formatRate } from '../format';
import { messageTypeLabel } from '../messages';
import { ActionFeedback, useRunAction } from '../useRunAction';
import { BroadcastForm } from './BroadcastForm';
import { broadcastStatus, targetLabel } from './status';

type ListProps = Extract<Props, { kind: 'list' }>;
type Row = ListProps['rows'][number];

const TABS: Array<{ id: 'all' | 'single' | 'dedup'; label: string; href: string }> = [
  { id: 'all', label: '全部', href: '/admin/broadcasts' },
  { id: 'single', label: '単アカ配信', href: '/admin/broadcasts?tab=single' },
  { id: 'dedup', label: '複アカ重複除外', href: '/admin/broadcasts?tab=dedup' },
];

export function BroadcastList({ viewer, account, tab, counts, rows, tags, events, accounts }: ListProps) {
  const { pending, error, notice, run, clear } = useRunAction();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/broadcasts?delete', { data: { id: target.id }, success: `「${target.title}」を削除しました。` });
    if (res) setDeleting(null);
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="一斉配信"
        description="友だちへまとめてメッセージを送ります。作成した配信は詳細の画面で確かめてから送信します。"
        meta={<AccountScope account={account} note="複数アカウント重複除外の配信は、選んだアカウントを含むものも表示します。" />}
        actions={
          !creating && (
            <Button icon="plus" onClick={() => setCreating(true)}>
              新規配信
            </Button>
          )
        }
      />
      <ActionFeedback error={error} notice={notice} onDismiss={clear} />

      {creating && (
        <BroadcastForm
          mode="create"
          tags={tags}
          events={events}
          accounts={accounts}
          canSchedule={viewer.canManage}
          accountName={account?.name ?? null}
          onCancel={() => setCreating(false)}
        />
      )}

      <nav aria-label="配信の種類" className="lc-broadcast-tabs">
        <ul role="list" className="lc-broadcast-tabs__list">
          {TABS.map((t) => (
            <li key={t.id}>
              <Link href={t.href as Href} className="lc-broadcast-tabs__link" aria-current={tab === t.id ? 'page' : undefined}>
                {t.label}（{counts[t.id]}）
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {rows.length === 0 ? (
        <EmptyState
          title={counts.all === 0 ? '配信がありません' : 'この種類の配信がありません'}
          description={counts.all === 0 ? '新規配信を作ると、ここに並びます。' : '別の種類のタブを選んでください。'}
          action={
            counts.all === 0 && !creating ? (
              <Button icon="plus" onClick={() => setCreating(true)}>
                新規配信
              </Button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          caption="一斉配信の一覧"
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'title',
              header: '配信タイトル',
              rowHeader: true,
              cell: (row) => (
                <span className="lc-stack lc-stack--sm">
                  <Link href={`/admin/broadcasts?id=${encodeURIComponent(row.id)}` as Href}>{row.title}</Link>
                  {row.targetType === 'multi-account-dedup' && <StatusBadge tone="info">複アカ</StatusBadge>}
                </span>
              ),
            },
            { key: 'type', header: '種別', cell: (row) => messageTypeLabel(row.messageType) },
            {
              key: 'status',
              header: '状態',
              cell: (row) => {
                const s = broadcastStatus(row);
                return (
                  <span className="lc-stack lc-stack--sm">
                    <StatusBadge tone={s.tone} icon={s.icon}>
                      {s.label}
                    </StatusBadge>
                    {row.lastError && <span className="lc-broadcast-error">{row.lastError}</span>}
                  </span>
                );
              },
            },
            { key: 'target', header: '配信対象', cell: (row) => targetLabel(row) },
            { key: 'scheduled', header: '予約日時', cell: (row) => formatDateTime(row.scheduledAt) },
            { key: 'sent', header: '送信完了日時', cell: (row) => formatDateTime(row.sentAt) },
            {
              key: 'insight',
              header: '実績',
              cell: (row) =>
                row.status !== 'sent' ? (
                  '—'
                ) : row.insight && row.insight.status === 'ready' ? (
                  <span>
                    配信 {formatNumber(row.insight.delivered)}、開封 {formatNumber(row.insight.uniqueImpression)}（{formatRate(row.insight.openRate)}）、クリック{' '}
                    {formatNumber(row.insight.uniqueClick)}（{formatRate(row.insight.clickRate)}）
                  </span>
                ) : (
                  '集計待ち'
                ),
            },
            {
              key: 'actions',
              header: '操作',
              cell: (row) => (
                <span className="lc-delivery-actions">
                  {row.status === 'sent' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="refresh"
                      loading={pending === `insight-${row.id}`}
                      onClick={() => run(`insight-${row.id}`, '/admin/broadcasts?fetchInsight', { data: { id: row.id }, success: 'インサイトを取得しました。' })}
                      aria-label={`「${row.title}」のインサイトを取得`}
                    >
                      インサイト取得
                    </Button>
                  )}
                  {(row.status === 'draft' || row.status === 'scheduled') && (
                    <Button size="sm" variant="tertiary" icon="trash" onClick={() => setDeleting(row)} aria-label={`「${row.title}」を削除`}>
                      削除
                    </Button>
                  )}
                </span>
              ),
            },
          ]}
        />
      )}

      <ConfirmDialog open={deleting !== null} title="配信を削除しますか？" confirmLabel="削除する" danger pending={pending === 'delete'} onCancel={() => setDeleting(null)} onConfirm={remove}>
        <p>「{deleting?.title}」を削除します。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}
