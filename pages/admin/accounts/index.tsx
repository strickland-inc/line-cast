// /admin/accounts。登録した全アカウントの管理（選択中のアカウントでは絞らない）。owner・admin だけが開ける。
import '../../../src/styles/pages/settings.css';
import { useShared } from '@void/react';
import { useState } from 'react';
import type { AdminAccountItem } from '../../../src/server/accounts/admin-views';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Notification, PageHeader } from '../../../src/ui';
import { PageNoticeBanner } from '../../../src/ui/booking';
import { AccountCard } from '../../../src/ui/settings/accounts/AccountCard';
import { CreateAccountForm } from '../../../src/ui/settings/accounts/CreateAccountForm';
import { EditAccountDialog } from '../../../src/ui/settings/accounts/EditAccountDialog';
import { LinkDomainSettings } from '../../../src/ui/settings/accounts/LinkDomainSettings';
import { ReorderDialog } from '../../../src/ui/settings/accounts/ReorderDialog';
import { SetupUrls } from '../../../src/ui/settings/accounts/SetupUrls';
import { useAccountsAction } from '../../../src/ui/settings/accounts/useAccountsAction';
import type { Props } from './index.server';

interface CreatedResult {
  kind: 'created';
  id: string;
  name: string;
  liffId: string | null;
}

export default function AccountsPage({
  accounts,
  loadError,
  selectedAccountId,
  linkBaseUrl,
  trackedLinkBaseUrl,
  base,
  profiles,
  canManageAccounts,
  canChangeCredentials,
}: Props) {
  const shared = useShared() as { accountsResult?: unknown } | undefined;
  const created = (shared?.accountsResult as CreatedResult | undefined)?.kind === 'created' ? (shared!.accountsResult as CreatedResult) : null;
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminAccountItem | null>(null);
  const [deleting, setDeleting] = useState<AdminAccountItem | null>(null);
  const [reordering, setReordering] = useState(false);
  const page = useAccountsAction();
  const selected = accounts.find((a) => a.id === selectedAccountId) ?? null;

  return (
    <div className="lc-stack">
      <PageHeader
        title="LINE アカウント（全アカウント）"
        description="登録した LINE 公式アカウントを、選択中のアカウントに関係なくすべて表示します。チャネルの情報、テスト送信先、既存友だちの移行を管理します。"
        actions={
          <div className="lc-cluster lc-cluster--sm">
            {accounts.length > 1 && (
              <Button variant="secondary" onClick={() => setReordering(true)}>
                並び替え
              </Button>
            )}
            {canManageAccounts && !creating && (
              <Button icon="plus" onClick={() => setCreating(true)}>
                アカウント追加
              </Button>
            )}
          </div>
        }
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />

      {created && (
        <Notification type="success" title="アカウントを登録しました" announce="none">
          <p>「{created.name}」を登録しました。LINE Developers で、次の URL を登録してください。</p>
          <SetupUrls base={base} liffId={created.liffId} />
        </Notification>
      )}

      {creating && canManageAccounts && (
        <Card title="アカウント追加">
          <CreateAccountForm base={base} onCancel={() => setCreating(false)} onCreated={() => setCreating(false)} />
        </Card>
      )}

      {loadError ? (
        <ErrorState title="アカウントを読み込めませんでした" description="データベースに接続できませんでした。しばらくしてから、もう一度お試しください。" />
      ) : accounts.length === 0 ? (
        <EmptyState
          title="LINE アカウントが登録されていません"
          description={canManageAccounts ? '「アカウント追加」から、LINE 公式アカウントを登録してください。' : 'オーナーに、LINE 公式アカウントの登録を依頼してください。'}
          action={
            canManageAccounts && !creating ? (
              <Button icon="plus" onClick={() => setCreating(true)}>
                アカウント追加
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card title="操作中のアカウント">
            {selected ? (
              <p>
                <strong>{selected.name}</strong>（Channel: {selected.channelId}）を操作しています。ほかの画面は、このアカウントのデータを出します。
              </p>
            ) : (
              <Notification type="warning" title="操作するアカウントを選んでください" headingLevel={3} announce="none">
                <p>下の一覧の「このアカウントを操作」か、サイドバーの切り替えで選べます。</p>
              </Notification>
            )}
          </Card>
          <div className="lc-account-list">
            {accounts.map((account) => (
              <AccountCard
                key={account.id}
                account={account}
                profiles={profiles}
                selected={account.id === selectedAccountId}
                canDelete={canManageAccounts}
                toggling={page.pending === `active:${account.id}`}
                onToggleActive={(next) =>
                  page.run(`active:${account.id}`, 'setActive', { id: account.id, isActive: next }, `「${account.name}」を${next ? '有効' : '無効'}にしました`)
                }
                onEdit={() => setEditing(account)}
                onDelete={() => setDeleting(account)}
              />
            ))}
          </div>
        </>
      )}

      <LinkDomainSettings linkBaseUrl={linkBaseUrl} trackedLinkBaseUrl={trackedLinkBaseUrl} />

      {editing && (
        <EditAccountDialog key={editing.id} account={editing} canChangeCredentials={canChangeCredentials} onClose={() => setEditing(null)} />
      )}
      {reordering && <ReorderDialog items={accounts.map((a) => ({ id: a.id, name: a.name }))} onClose={() => setReordering(false)} />}
      <ConfirmDialog
        open={deleting !== null}
        title="LINE アカウントを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const target = deleting;
          await page.run('delete', 'delete', { id: target.id }, `「${target.name}」を削除しました`);
          setDeleting(null);
        }}
      >
        <p>
          「{deleting?.name}」を削除します。
          {deleting?.id === selectedAccountId
            ? '現在操作中のため、削除後は別のアカウントへ自動で切り替わります。'
            : 'この操作は取り消せません。'}
        </p>
        <p>友だちや予約などのデータが残っているアカウントは削除できません。その場合は無効にしてください。</p>
      </ConfirmDialog>
    </div>
  );
}
