// /admin/automations。イベント駆動の自動化ルールの一覧。
// 選択中のアカウントで作る、編集の画面がある、権限の無い操作を出さない。
import '../../../src/styles/pages/analytics.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  LinkButton,
  Notification,
  PageHeader,
  StatusBadge,
  Switch,
  type DataTableColumn,
} from '../../../src/ui';
import { automationActionLabel, automationEventLabel } from '../../../src/ui/analytics/labels';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { PromptTemplates } from '../../../src/ui/analytics/PromptTemplates';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type Automation = Props['automations'][number];

const PROMPTS = [
  {
    title: 'オートメーションルール作成',
    prompt:
      'LINE CAST のオートメーション（イベント → アクション）のルールを作りたい。\n1. 目的に合うトリガー（友だち追加、タグ変更、メッセージ受信など）を選ぶ\n2. 実行するアクションを JSON の配列で書く（例 [{"type":"add_tag","params":{"tag_id":"…"}}]）\n3. 条件の JSON と優先度の決め方を示す\n設定の手順の形で答えてください。',
  },
  {
    title: 'オートメーション効果分析',
    prompt:
      'LINE CAST のオートメーションの効果を確かめたい。\n1. ルールごとの実行回数と成功・失敗の割合をまとめる\n2. 重なっているルールや動いていないルールを見つける\n3. 優先度や条件の見直し案を挙げる\nレポートの形で答えてください。',
  },
];

type Pending = { kind: 'toggle'; rule: Automation; next: boolean } | { kind: 'delete'; rule: Automation };

export default function AutomationsPage({ automations, loadFailed, canManage, accountName, notice }: Props) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<string | null>(notice);
  const run = useServerAction();

  const toggle = async (rule: Automation, next: boolean) => {
    const ok = await run.run('/admin/automations?toggle', { id: rule.id, isActive: next });
    if (ok) setMessage(`「${rule.name}」を${next ? '有効' : '無効'}にしました。`);
  };

  const onToggle = (rule: Automation, next: boolean) => {
    // 全アカウント共通のルールは、すべてのアカウントに効くので確かめてから変える
    if (rule.lineAccountId === null) setPending({ kind: 'toggle', rule, next });
    else void toggle(rule, next);
  };

  const confirm = async () => {
    if (!pending) return;
    if (pending.kind === 'toggle') {
      await toggle(pending.rule, pending.next);
    } else {
      const ok = await run.run('/admin/automations?delete', { id: pending.rule.id });
      if (ok) setMessage(`「${pending.rule.name}」を削除しました。`);
    }
    setPending(null);
  };

  const columns: DataTableColumn<Automation>[] = [
    {
      key: 'name',
      header: 'ルール名',
      rowHeader: true,
      cell: (a) => (
        <span className="lc-an-auto-name">
          <span>{a.name}</span>
          {a.lineAccountId === null && (
            <StatusBadge tone="warning" icon="info">
              全アカウント共通
            </StatusBadge>
          )}
          {a.description && <span className="lc-an-auto-name__desc">{a.description}</span>}
        </span>
      ),
    },
    {
      key: 'flow',
      header: 'トリガー → アクション',
      cell: (a) => (
        <span className="lc-an-auto-flow">
          <StatusBadge tone="info" icon="dot">
            {automationEventLabel(a.eventType)}
          </StatusBadge>
          <span aria-hidden="true">→</span>
          <span className="lc-visually-hidden">のとき、</span>
          <span>{a.actionTypes.length > 0 ? a.actionTypes.map(automationActionLabel).join(' + ') : 'アクションなし'}</span>
          {a.templateReferenceCount > 0 && (
            <Link href={'/admin/templates' as Href} className="lc-an-auto-flow__templates">
              テンプレート参照 × {a.templateReferenceCount}
            </Link>
          )}
        </span>
      ),
    },
    { key: 'priority', header: '優先度', align: 'end', cell: (a) => <span className="lc-an-num">{a.priority}</span> },
    {
      key: 'status',
      header: '状態',
      cell: (a) =>
        canManage ? (
          <Switch
            label={<span className="lc-visually-hidden">「{a.name}」を有効にする</span>}
            checked={a.isActive}
            onChange={(next) => onToggle(a, next)}
            disabled={run.pending}
            onText="有効"
            offText="無効"
          />
        ) : (
          <StatusBadge tone={a.isActive ? 'success' : 'neutral'}>{a.isActive ? '有効' : '無効'}</StatusBadge>
        ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '操作',
            cell: (a: Automation) => (
              <span className="lc-an-row-actions">
                <LinkButton
                  href={`/admin/automations/edit?id=${encodeURIComponent(a.id)}` as Href}
                  variant="tertiary"
                  size="sm"
                  icon="edit"
                  aria-label={`「${a.name}」を編集`}
                >
                  編集
                </LinkButton>
                <Button
                  variant="tertiary"
                  size="sm"
                  icon="trash"
                  onClick={() => setPending({ kind: 'delete', rule: a })}
                  aria-label={`「${a.name}」を削除`}
                >
                  削除
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  const newButton = canManage ? (
    <LinkButton href={'/admin/automations/new' as Href} variant="primary" icon="plus">
      新規ルール
    </LinkButton>
  ) : null;

  return (
    <div className="lc-an-page">
      <PageHeader
        title="オートメーション"
        description="イベントをきっかけに、タグ付与・シナリオ開始・送信などを自動で実行するルール"
        meta={
          accountName
            ? `選択中のアカウント「${accountName}」のルールと、全アカウント共通のルールを表示しています。`
            : 'LINE アカウントがありません。全アカウント共通のルールだけを表示しています。'
        }
        actions={
          <>
            <PromptTemplates prompts={PROMPTS} />
            {newButton}
          </>
        }
      />

      {message && <Notification type="success" title={message} onDismiss={() => setMessage(null)} />}
      {run.error && (
        <Notification type="error" title="操作を完了できませんでした" onDismiss={run.reset}>
          <p>{run.error}</p>
        </Notification>
      )}
      {!canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>ルールの作成・変更・削除は、オーナーと管理者だけができます。</p>
        </Notification>
      )}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="オートメーションを読み込めませんでした" />
      ) : automations.length === 0 ? (
        <EmptyState
          title="オートメーションがありません"
          description={canManage ? '「新規ルール」から、イベントと実行するアクションを決めて作成してください。' : undefined}
          action={newButton}
        />
      ) : (
        <DataTable
          caption={`オートメーションの一覧（${automations.length}件、優先度の高い順）`}
          columns={columns}
          rows={automations}
          rowKey={(a) => a.id}
        />
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending?.kind === 'delete' ? 'オートメーションを削除しますか？' : '全アカウント共通ルールを変更しますか？'}
        confirmLabel={pending?.kind === 'delete' ? '削除する' : pending?.next ? '有効にする' : '無効にする'}
        danger={pending?.kind === 'delete'}
        pending={run.pending}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      >
        {pending?.kind === 'delete' ? (
          <p>
            「{pending.rule.name}」を削除します。この操作は取り消せません。
            {pending.rule.lineAccountId === null && '全アカウントから消えます。'}
          </p>
        ) : (
          <p>
            「{pending?.rule.name}」を{pending?.kind === 'toggle' && pending.next ? '有効' : '無効'}
            にします。すべてのLINEアカウントに影響します。
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
