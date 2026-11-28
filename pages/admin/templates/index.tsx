// /admin/templates。メッセージテンプレートの一覧。種類と使用数で絞り（URL の ?filter=）、詳細は ?id= で開く。
import '../../../src/styles/pages/delivery.css';
import { Link, useRouter } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, ConfirmDialog, DataTable, EmptyState, Notification, PageHeader, StatusBadge, type DataTableColumn } from '../../../src/ui';
import { AccountScope, ActionFeedback, formatDate, formatNumber, messageTypeLabel, summarizeContent, useRunAction } from '../../../src/ui/delivery';
import { CreateTemplateDialog } from '../../../src/ui/delivery/templates/CreateTemplateDialog';
import { TEMPLATE_FILTERS, TEMPLATE_FILTER_LABEL, templatesHref } from '../../../src/ui/delivery/templates/filters';
import { TemplateDetailDialog, usageTotal } from '../../../src/ui/delivery/templates/TemplateDetailDialog';
import type { Props } from './index.server';

type Template = Props['templates'][number];

export default function TemplatesPage({ viewer, filter, totalCount, templates, detail, detailError }: Props) {
  const router = useRouter();
  const { pending, error, notice, run, clear } = useRunAction();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; name: string; usage: number } | null>(null);

  const closeDetail = () => {
    clear();
    void router.visit(templatesHref(filter) as Href, { preserveScroll: true });
  };

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/templates?delete', {
      data: { id: target.id, filter },
      success: `「${target.name}」を削除しました。`,
    });
    if (res) setDeleting(null);
  };

  const columns: DataTableColumn<Template>[] = [
    {
      key: 'type',
      header: '種類',
      cell: (t) => <StatusBadge tone="info">{messageTypeLabel(t.messageType)}</StatusBadge>,
    },
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (t) => <Link href={templatesHref(filter, t.id) as Href}>{t.name}</Link>,
    },
    {
      key: 'content',
      header: '本文',
      cell: (t) => <span className="lc-template-content">{summarizeContent(t.messageType, t.messageContent, 60)}</span>,
    },
    { key: 'category', header: 'カテゴリ', cell: (t) => <StatusBadge tone="neutral">{t.category}</StatusBadge> },
    { key: 'usage', header: '使用数', align: 'end', cell: (t) => `${formatNumber(t.usageCount)} 件` },
    { key: 'updatedAt', header: '更新日', cell: (t) => formatDate(t.updatedAt) },
    {
      key: 'actions',
      header: '操作',
      cell: (t) => (
        <span className="lc-delivery-actions">
          <Link href={templatesHref(filter, t.id) as Href} className="lc-button lc-button--secondary lc-button--sm" aria-label={`「${t.name}」の詳細`}>
            詳細
          </Link>
          {viewer.canManage && (
            <Button
              size="sm"
              variant="tertiary"
              icon="trash"
              aria-label={`「${t.name}」を削除`}
              onClick={() => setDeleting({ id: t.id, name: t.name, usage: t.usageCount })}
            >
              削除
            </Button>
          )}
        </span>
      ),
    },
  ];

  const newButton = viewer.canManage ? (
    <Button icon="plus" onClick={() => setCreating(true)}>
      新規テンプレート
    </Button>
  ) : undefined;
  const dialogOpen = creating || detail !== null || deleting !== null;

  return (
    <div className="lc-stack">
      <PageHeader
        title="メッセージテンプレート"
        description="自動返信、オートメーション、シナリオのステップから参照するメッセージを管理します。"
        meta={<AccountScope account={null} allAccounts note="テンプレートは LINE アカウントごとには分かれていません。" />}
        actions={newButton}
      />

      <ActionFeedback error={dialogOpen ? null : error} notice={notice} onDismiss={clear} />

      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>テンプレートの作成、変更、削除はオーナーと管理者だけができます。</p>
        </Notification>
      )}

      {detailError && (
        <Notification type="error" title="詳細を開けませんでした">
          <p>{detailError}</p>
        </Notification>
      )}

      <nav aria-label="種類と使用状況で絞り込む">
        <ul className="lc-template-filter" role="list">
          {TEMPLATE_FILTERS.map((f) => (
            <li key={f}>
              <Link
                href={templatesHref(f) as Href}
                className={f === filter ? 'lc-template-filter__link lc-template-filter__link--current' : 'lc-template-filter__link'}
                aria-current={f === filter ? 'page' : undefined}
                preserveScroll
              >
                {TEMPLATE_FILTER_LABEL[f]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {templates.length === 0 ? (
        <EmptyState
          title={totalCount === 0 ? 'テンプレートがありません' : 'この条件に合うテンプレートはありません'}
          description={totalCount === 0 ? '新しいテンプレートを作ると、ここに並びます。' : '絞り込みを「全て」に戻すと、すべてのテンプレートが見えます。'}
          action={filter === 'all' ? newButton : undefined}
        />
      ) : (
        <DataTable caption={`テンプレートの一覧（${TEMPLATE_FILTER_LABEL[filter]}、${templates.length} 件）`} hideCaption columns={columns} rows={templates} rowKey={(t) => t.id} />
      )}

      <CreateTemplateDialog open={creating} onClose={() => setCreating(false)} run={run} pending={pending === 'create'} error={creating ? error : null} filter={filter} />

      <TemplateDetailDialog
        detail={detail}
        canManage={viewer.canManage}
        onClose={closeDetail}
        onRequestDelete={() => detail && setDeleting({ id: detail.id, name: detail.name, usage: usageTotal(detail) })}
        run={run}
        pending={pending}
        error={detail && !deleting ? error : null}
      />

      <ConfirmDialog
        open={deleting !== null}
        title="テンプレートを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        <p>「{deleting?.name}」を削除します。</p>
        {deleting && deleting.usage > 0 && <p>{deleting.usage}箇所で使用中です。削除すると参照が解除されます。</p>}
        {error && deleting && <p role="alert">{error}</p>}
      </ConfirmDialog>
    </div>
  );
}
