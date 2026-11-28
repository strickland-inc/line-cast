// /admin/health。LINE アカウントごとの BAN リスクとエラーの記録を見て、危険なアカウントの友だちを移す。
import '../../../src/styles/pages/settings.css';
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Icon,
  LinkButton,
  PageHeader,
  Select,
  VisuallyHidden,
  cx,
  type DataTableColumn,
} from '../../../src/ui';
import { PageNoticeBanner, formatJstDateTime } from '../../../src/ui/booking';
import { MigrationStatusBadge, RiskBadge } from '../../../src/ui/settings/health-labels';
import { useSettingsAction } from '../../../src/ui/settings/useSettingsAction';
import type { Props } from './index.server';

type Account = Props['accounts'][number];
type Log = Account['logs'][number];
type Migration = Props['migrations'][number];

const logColumns: DataTableColumn<Log>[] = [
  { key: 'createdAt', header: '日時', rowHeader: true, cell: (l) => <span className="lc-settings-nowrap">{formatJstDateTime(l.createdAt)}</span> },
  { key: 'errorCode', header: 'エラーコード', cell: (l) => (l.errorCode == null ? 'なし' : String(l.errorCode)) },
  { key: 'errorCount', header: 'エラー数', align: 'end', cell: (l) => `${l.errorCount}件` },
  { key: 'checkPeriod', header: 'チェック期間', cell: (l) => l.checkPeriod },
  { key: 'riskLevel', header: 'リスク', cell: (l) => <RiskBadge level={l.riskLevel} /> },
];

function AccountCard({
  account,
  others,
  canMigrate,
  onMigrate,
}: {
  account: Account;
  others: Account[];
  canMigrate: boolean;
  onMigrate: (to: Account) => void;
}) {
  const [open, setOpen] = useState(account.riskLevel === 'danger');
  const [target, setTarget] = useState('');
  const [error, setError] = useState<string | undefined>();
  const panelId = `health-${account.id}`;
  const titleId = `health-title-${account.id}`;
  const candidates = others.filter((o) => o.isActive);

  return (
    <section className={cx('lc-card', 'lc-settings-health-card', open && 'lc-settings-health-card--open')} aria-labelledby={titleId}>
      <div className="lc-card__header">
        <div className="lc-stack lc-stack--sm">
          <h2 className="lc-card__title" id={titleId}>
            {account.name}
          </h2>
          <p className="lc-text-muted lc-settings-mono">Channel ID {account.channelId}{account.isActive ? '' : '（無効）'}</p>
          <div>
            <RiskBadge level={account.riskLevel} />
          </div>
        </div>
      </div>
      <div className="lc-card__body lc-stack lc-stack--sm">
        <button
          type="button"
          className="lc-settings-disclosure"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={20} />
          ヘルスログ{account.riskLevel === 'danger' ? 'と友だちの移行' : ''}を{open ? '閉じる' : '開く'}
          <VisuallyHidden>（{account.name}）</VisuallyHidden>
        </button>
        <div id={panelId} hidden={!open} className="lc-stack lc-stack--sm">
          <DataTable
            caption={`${account.name}のヘルスログ（新しい順に50件まで）`}
            dense
            columns={logColumns}
            rows={account.logs}
            rowKey={(l) => l.id}
            empty="ヘルスログがありません。"
          />
          {account.riskLevel === 'danger' && canMigrate && (
            <form
              className="lc-stack lc-stack--sm lc-settings-migrate"
              onSubmit={(e) => {
                e.preventDefault();
                const to = candidates.find((o) => o.id === target);
                if (!to) {
                  setError('移行先のアカウントを選んでください');
                  return;
                }
                setError(undefined);
                onMigrate(to);
              }}
            >
              <h3 className="lc-settings-detail__title">友だちを移行する</h3>
              <p>
                移行先のアカウントも友だち追加している人を、移行先のアカウントの友だちとして付け替えます。移行先を追加していない人は、このアカウントに残ります。
              </p>
              <Select
                label="移行先のアカウント"
                placeholder={candidates.length === 0 ? '移行できる有効なアカウントがありません' : '選択してください'}
                options={candidates.map((o) => ({ value: o.id, label: `${o.name} (${o.channelId})` }))}
                value={target}
                disabled={candidates.length === 0}
                onChange={(e) => setTarget(e.target.value)}
                error={error}
              />
              <div>
                <Button type="submit" variant="danger" disabled={candidates.length === 0}>
                  移行を開始
                </Button>
              </div>
            </form>
          )}
          {account.riskLevel === 'danger' && !canMigrate && (
            <p className="lc-text-muted">友だちの移行は、オーナーと管理者だけができます。</p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function HealthPage({ accounts, migrations, canMigrate, loadError }: Props) {
  const page = useSettingsAction();
  const [confirm, setConfirm] = useState<{ from: Account; to: Account } | null>(null);
  const name = new Map(accounts.map((a) => [a.id, a.name]));

  const migrationColumns: DataTableColumn<Migration>[] = [
    { key: 'from', header: '移行元', rowHeader: true, cell: (m) => name.get(m.fromAccountId) ?? m.fromAccountId },
    { key: 'to', header: '移行先', cell: (m) => name.get(m.toAccountId) ?? m.toAccountId },
    { key: 'status', header: '状態', cell: (m) => <MigrationStatusBadge status={m.status} /> },
    {
      key: 'progress',
      header: '進捗',
      cell: (m) => (
        <span className="lc-settings-progress">
          <progress max={Math.max(1, m.totalCount)} value={m.migratedCount} aria-label={`${m.totalCount}人中${m.migratedCount}人を移行`} />
          <span>
            {m.migratedCount} / {m.totalCount}人
          </span>
        </span>
      ),
    },
    { key: 'createdAt', header: '開始日時', cell: (m) => <span className="lc-settings-nowrap">{formatJstDateTime(m.createdAt)}</span> },
    { key: 'completedAt', header: '完了日時', cell: (m) => <span className="lc-settings-nowrap">{formatJstDateTime(m.completedAt)}</span> },
  ];

  const startMigration = async () => {
    if (!confirm) return;
    const { from, to } = confirm;
    const res = await page.run('migrate', '/admin/health?migrate', { data: { fromAccountId: from.id, toAccountId: to.id } });
    setConfirm(null);
    const migration = (res?.result as { migration?: Migration } | undefined)?.migration;
    if (!migration) return;
    if (migration.status === 'completed') {
      page.setNotice({
        type: 'success',
        text: `「${from.name}」の友だち ${migration.totalCount}人のうち、「${to.name}」も友だち追加している ${migration.migratedCount}人を移しました。残りの人は「${from.name}」に残っています。`,
      });
    } else {
      page.setNotice({
        type: 'error',
        text: `移行できませんでした（状態: ${migration.status === 'failed' ? '失敗' : migration.status}）。友だちは移していません。移行先のアカウントの友だちの一覧を LINE から読めなかったか、確かめられる人数（500人）を超えています。`,
      });
    }
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="BAN 検知"
        description="全アカウントの BAN のリスクとエラーの記録です。リスクが「危険」のアカウントは、友だちを別のアカウントへ移せます。"
        actions={
          <LinkButton variant="tertiary" href="/admin/emergency" icon="warning">
            緊急コントロール
          </LinkButton>
        }
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {loadError ? (
        <ErrorState title="読み込めませんでした" />
      ) : accounts.length === 0 ? (
        <EmptyState
          title="LINE アカウントが登録されていません"
          description="先に「LINE アカウント」の画面でアカウントを登録してください。"
          action={<LinkButton href="/admin/accounts">LINE アカウントへ</LinkButton>}
        />
      ) : (
        <div className="lc-settings-health-grid">
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              others={accounts.filter((a) => a.id !== account.id)}
              canMigrate={canMigrate}
              onMigrate={(to) => setConfirm({ from: account, to })}
            />
          ))}
        </div>
      )}
      {!loadError && (
        <DataTable
          caption="移行履歴"
          columns={migrationColumns}
          rows={migrations}
          rowKey={(m) => m.id}
          empty="移行履歴はありません。"
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        title="友だちを移行しますか？"
        confirmLabel="移行する"
        danger
        pending={page.pending === 'migrate'}
        onCancel={() => setConfirm(null)}
        onConfirm={startMigration}
      >
        <p>
          「{confirm?.from.name}」の友だちのうち、「{confirm?.to.name}」も友だち追加している人を「{confirm?.to.name}」へ付け替えます。付け替えた人には、以後「{confirm?.to.name}」から配信されます。元には戻せません。
        </p>
      </ConfirmDialog>
    </div>
  );
}
