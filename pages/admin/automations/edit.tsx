// /admin/automations/edit?id=。オートメーションの編集と、最近の実行ログ。
import '../../../src/styles/pages/analytics.css';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Card, DataTable, EmptyState, LinkButton, Notification, PageHeader, StatusBadge, type DataTableColumn } from '../../../src/ui';
import { AutomationForm } from '../../../src/ui/analytics/automation-form';
import { formatDateTime, shortId } from '../../../src/ui/analytics/format';
import { LoadFailure } from '../../../src/ui/analytics/PageStates';
import type { Props } from './edit.server';

type Log = Props['logs'][number];

const STATUS: Record<string, { tone: 'success' | 'warning' | 'danger' | 'neutral'; label: string }> = {
  success: { tone: 'success', label: '成功' },
  partial: { tone: 'warning', label: '一部失敗' },
  failed: { tone: 'danger', label: '失敗' },
};

const logColumns: DataTableColumn<Log>[] = [
  { key: 'createdAt', header: '日時', rowHeader: true, cell: (l) => formatDateTime(l.createdAt) },
  { key: 'friendId', header: '友だち', cell: (l) => <span className="lc-an-mono">{shortId(l.friendId)}</span> },
  {
    key: 'status',
    header: '結果',
    cell: (l) => {
      const s = STATUS[l.status] ?? { tone: 'neutral' as const, label: l.status };
      return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
    },
  },
];

export default function EditAutomationPage({ id, values, accountName, logs, logsFailed }: Props) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="lc-an-page">
      <PageHeader
        title="オートメーションの編集"
        breadcrumbs={[{ label: 'オートメーション', href: '/admin/automations' as Href }, { label: values.name }]}
        description={values.name}
      />
      {saved && <Notification type="success" title="オートメーションを保存しました。" onDismiss={() => setSaved(false)} />}
      <AutomationForm
        key={id}
        mode="edit"
        actionUrl="/admin/automations/edit"
        initial={values}
        extraData={{ id }}
        accountName={accountName}
        onSaved={() => setSaved(true)}
        cancel={
          <LinkButton href={'/admin/automations' as Href} variant="secondary">
            一覧に戻る
          </LinkButton>
        }
      />
      <Card title="最近の実行ログ">
        {logsFailed ? (
          <LoadFailure title="実行ログを読み込めませんでした" headingLevel={3} />
        ) : logs.length === 0 ? (
          <EmptyState title="まだ実行されていません" headingLevel={3} />
        ) : (
          <DataTable caption="最近の実行ログ（新しい順、20件まで）" hideCaption columns={logColumns} rows={logs} rowKey={(l) => l.id} dense />
        )}
      </Card>
    </div>
  );
}
