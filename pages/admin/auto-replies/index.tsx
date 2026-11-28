// /admin/auto-replies。キーワードの自動返信ルール。
import '../../../src/styles/pages/analytics.css';
import { Link } from '@void/react';
import { useMemo, useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Notification,
  PageHeader,
  StatusBadge,
  type BadgeTone,
  type DataTableColumn,
  type IconName,
} from '../../../src/ui';
import {
  AutoReplyDialog,
  draftFromRule,
  emptyAutoReplyDraft,
  type AutoReplyDraft,
} from '../../../src/ui/analytics/autoreply-dialog';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type Rule = Props['rules'][number];
type Effective = Rule['effectiveAccounts'][number];

const RESPONSE_TYPE: Record<string, { label: string; tone: BadgeTone }> = {
  text: { label: 'テキスト（text）', tone: 'info' },
  flex: { label: 'Flex（flex）', tone: 'info' },
  image: { label: '画像（image）', tone: 'info' },
  silent: { label: '返信なし（silent）', tone: 'warning' },
};

const EFFECTIVE: Record<Effective['status'], { label: string; tone: BadgeTone; icon: IconName }> = {
  reply: { label: '返信あり', tone: 'success', icon: 'check' },
  silent: { label: '返信なし', tone: 'warning', icon: 'pause' },
  not_applicable: { label: '適用外', tone: 'neutral', icon: 'blocked' },
};

function EffectiveAccounts({ accounts }: { accounts: Effective[] }) {
  if (accounts.length === 0) return <span className="lc-text-muted">アカウントなし</span>;
  return (
    <ul className="lc-an-chips" role="list">
      {accounts.map((a) => {
        const s = EFFECTIVE[a.status];
        return (
          <li key={a.accountId}>
            <StatusBadge
              tone={s.tone}
              icon={a.via === 'automation' ? 'refresh' : s.icon}
              className={a.status === 'not_applicable' ? 'lc-an-ar-na' : undefined}
            >
              {a.accountName}：{s.label}
              {a.via === 'automation' && '（オートメーション経由）'}
            </StatusBadge>
          </li>
        );
      })}
    </ul>
  );
}

export default function AutoRepliesPage({ rules, templates, loadFailed, canManage, accountName }: Props) {
  const templateNames = useMemo(() => new Map(templates.map((t) => [t.id, t.name])), [templates]);
  const [editing, setEditing] = useState<AutoReplyDraft | null>(null);
  const [lastDraft, setLastDraft] = useState<AutoReplyDraft>(() => emptyAutoReplyDraft(Boolean(accountName)));
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const remove = useServerAction();

  const open = (draft: AutoReplyDraft) => {
    setLastDraft(draft);
    setEditing(draft);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await remove.run('/admin/auto-replies?delete', { id: deleting.id });
    if (ok) setMessage(`「${deleting.keyword}」を削除しました。`);
    setDeleting(null);
  };

  const columns: DataTableColumn<Rule>[] = [
    { key: 'keyword', header: 'キーワード', rowHeader: true, cell: (r) => r.keyword },
    { key: 'matchType', header: '一致方法', cell: (r) => (r.matchType === 'contains' ? '包含' : '完全一致') },
    {
      key: 'responseType',
      header: '返信形式',
      cell: (r) => {
        const t = RESPONSE_TYPE[r.responseType] ?? { label: r.responseType, tone: 'neutral' as const };
        return (
          <StatusBadge tone={t.tone} icon="dot">
            {t.label}
          </StatusBadge>
        );
      },
    },
    {
      key: 'template',
      header: 'テンプレート',
      cell: (r) => {
        if (!r.templateId) return <span className="lc-text-muted">inline</span>;
        const name = templateNames.get(r.templateId);
        return name ? (
          <Link href={'/admin/templates' as Href}>{name}</Link>
        ) : (
          <span className="lc-an-mono">未知 {r.templateId.slice(0, 6)}</span>
        );
      },
    },
    { key: 'accounts', header: '適用アカウント', cell: (r) => <EffectiveAccounts accounts={r.effectiveAccounts} /> },
    {
      key: 'isActive',
      header: '状態',
      cell: (r) => <StatusBadge tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? '有効' : '無効'}</StatusBadge>,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '操作',
            cell: (r: Rule) => (
              <span className="lc-an-row-actions">
                <Button variant="tertiary" size="sm" icon="edit" onClick={() => open(draftFromRule(r))} aria-label={`「${r.keyword}」を編集`}>
                  編集
                </Button>
                <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(r)} aria-label={`「${r.keyword}」を削除`}>
                  削除
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  const newButton = canManage ? (
    <Button icon="plus" onClick={() => open(emptyAutoReplyDraft(Boolean(accountName)))}>
      新規ルール
    </Button>
  ) : null;

  return (
    <div className="lc-an-page">
      <PageHeader
        title="自動返信ルール"
        description="キーワードの完全一致か部分一致で返信するルールと、そのルールが効くアカウント"
        meta={
          accountName
            ? `選択中のアカウント「${accountName}」のルールと、全アカウント共通のルールを表示しています。`
            : 'LINE アカウントがありません。全アカウント共通のルールだけを表示しています。'
        }
        actions={newButton}
      />

      {message && <Notification type="success" title={message} onDismiss={() => setMessage(null)} />}
      {remove.error && (
        <Notification type="error" title="削除に失敗しました" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}
      {!canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>ルールの作成・変更・削除は、オーナーと管理者だけができます。</p>
        </Notification>
      )}

      <Notification type="info" title="適用アカウントの表示" announce="none">
        <ul className="lc-an-ar-legend" role="list">
          <li>
            <StatusBadge tone="success" icon="check">返信あり</StatusBadge>：そのアカウントでキーワードに返信します。
          </li>
          <li>
            <StatusBadge tone="warning" icon="pause">返信なし</StatusBadge>：一致しても返信しません（silent）。
          </li>
          <li>
            <StatusBadge tone="neutral" icon="blocked">適用外</StatusBadge>：ほかのアカウント用のルールなので、このアカウントでは動きません。
          </li>
          <li>
            <StatusBadge tone="success" icon="refresh">オートメーション経由</StatusBadge>：同じキーワードのオートメーションが返信します。
          </li>
        </ul>
      </Notification>

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="読み込みに失敗しました" />
      ) : rules.length === 0 ? (
        <EmptyState
          title="自動返信ルールがありません"
          description={canManage ? '「新規ルール」から、キーワードと返信の内容を決めて作成してください。' : undefined}
          action={newButton}
        />
      ) : (
        <DataTable caption={`自動返信ルールの一覧（${rules.length}件、新しい順）`} columns={columns} rows={rules} rowKey={(r) => r.id} />
      )}

      {canManage && (
        <AutoReplyDialog
          open={editing !== null}
          draft={editing ?? lastDraft}
          templates={templates}
          accountName={accountName}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setMessage(text);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="自動返信ルールを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>
          キーワード「{deleting?.keyword}」のルールを削除します。この操作は取り消せません。
          {deleting?.lineAccountId === null && '全アカウントから消えます。'}
        </p>
      </ConfirmDialog>
    </div>
  );
}
