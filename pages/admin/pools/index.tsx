// /admin/pools。プールの一覧、作成、削除、公開 URL のコピーと、所属アカウントの追加・一時停止・外す。
import '../../../src/styles/pages/settings.css';
import { useForm } from '@void/react';
import { useState } from 'react';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  PageHeader,
  Select,
  StatusBadge,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { ActionForm, CopyField, PageNoticeBanner, renderFormError } from '../../../src/ui/booking';
import { useSettingsAction } from '../../../src/ui/settings/useSettingsAction';
import type { Props } from './index.server';

type Pool = Props['pools'][number];
type PoolAccount = Pool['accounts'][number];
type Run = ReturnType<typeof useSettingsAction>['run'];

function poolUrl(base: string, slug: string): string {
  return `${base}/pool/${encodeURIComponent(slug)}`;
}

function CreatePoolDialog({ accounts, onClose }: { accounts: Props['accounts']; onClose: () => void }) {
  const form = useForm('/admin/pools?create', { slug: '', name: '', activeAccountId: '' } as never, {
    throwOnError: false,
    onSuccess: onClose,
  });
  const data = form.data as Record<string, string>;
  const errors = form.errors as Record<string, string | undefined>;
  const set = (key: string, value: string) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const formId = 'pool-form';
  return (
    <Dialog
      open
      onClose={onClose}
      title="新規プール"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={form.pending}>
            作成する
          </Button>
        </>
      }
    >
      <ActionForm form={form} id={formId} className="lc-stack lc-stack--sm" noValidate renderError={renderFormError('作成できませんでした')}>
        <TextField
          label="スラッグ"
          name="slug"
          required
          autoComplete="off"
          spellCheck={false}
          hint="公開 URL の末尾になります。半角の小文字・数字・「-」「_」で入力します（例 spring-campaign）。"
          value={data.slug ?? ''}
          onChange={(e) => set('slug', e.target.value)}
          error={errors.slug}
        />
        <TextField
          label="表示名"
          name="name"
          required
          value={data.name ?? ''}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
        />
        <Select
          label="最初の所属アカウント"
          name="activeAccountId"
          required
          placeholder="選択してください"
          options={accounts.filter((a) => a.isActive).map((a) => ({ value: a.id, label: a.name }))}
          value={data.activeAccountId ?? ''}
          onChange={(e) => set('activeAccountId', e.target.value)}
          error={errors.activeAccountId}
        />
      </ActionForm>
    </Dialog>
  );
}

function PoolCard({
  pool,
  accounts,
  base,
  canEdit,
  run,
  pending,
  onDelete,
  onRemove,
}: {
  pool: Pool;
  accounts: Props['accounts'];
  base: string;
  canEdit: boolean;
  run: Run;
  pending: string | null;
  onDelete: () => void;
  onRemove: (account: PoolAccount) => void;
}) {
  const [adding, setAdding] = useState('');
  const [addError, setAddError] = useState<string | undefined>();
  const inPool = new Set(pool.accounts.map((a) => a.lineAccountId));
  const candidates = accounts.filter((a) => !inPool.has(a.id));

  const columns: DataTableColumn<PoolAccount>[] = [
    { key: 'name', header: 'アカウント', rowHeader: true, cell: (a) => a.accountName },
    {
      key: 'status',
      header: '振り分け',
      cell: (a) => (a.isActive ? <StatusBadge tone="success">振り分け中</StatusBadge> : <StatusBadge icon="pause">一時停止中</StatusBadge>),
    },
  ];
  if (canEdit) {
    columns.push({
      key: 'actions',
      header: '操作',
      cell: (a) => (
        <div className="lc-cluster lc-cluster--sm">
          <Button
            variant="tertiary"
            size="sm"
            loading={pending === `toggle-${a.id}`}
            aria-label={`${pool.name}の${a.accountName}を${a.isActive ? '一時停止' : '再開'}`}
            onClick={() =>
              run(`toggle-${a.id}`, '/admin/pools?setAccountActive', {
                data: { poolId: pool.id, poolAccountId: a.id, isActive: !a.isActive },
                success: `${a.accountName} を${a.isActive ? '一時停止' : '再開'}しました`,
              })
            }
          >
            {a.isActive ? '一時停止' : '再開'}
          </Button>
          <Button variant="tertiary" size="sm" onClick={() => onRemove(a)} aria-label={`${pool.name}から${a.accountName}を外す`}>
            外す
          </Button>
        </div>
      ),
    });
  }

  return (
    <Card
      title={
        <span className="lc-cluster lc-cluster--sm">
          <span>{pool.name}</span>
          {pool.isMain && <StatusBadge tone="info" icon="check">既定</StatusBadge>}
          {!pool.isActive && <StatusBadge icon="pause">停止中</StatusBadge>}
        </span>
      }
      actions={
        canEdit && !pool.isMain ? (
          <Button variant="tertiary" size="sm" icon="trash" onClick={onDelete} aria-label={`${pool.name}を削除`}>
            削除
          </Button>
        ) : undefined
      }
    >
      <div className="lc-stack lc-stack--sm">
        <dl className="lc-settings-meta">
          <div>
            <dt>スラッグ</dt>
            <dd className="lc-settings-mono">{pool.slug}</dd>
          </div>
        </dl>
        <CopyField label="公開 URL" value={poolUrl(base, pool.slug)} hint="この URL から友だち追加すると、振り分け中のアカウントのどれかに案内します。" />
        <DataTable
          caption={`${pool.name}の所属アカウント`}
          hideCaption
          dense
          columns={columns}
          rows={pool.accounts}
          rowKey={(a) => a.id}
          empty="所属アカウントなし"
        />
        {canEdit && (
          <form
            className="lc-settings-inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!adding) {
                setAddError('追加するアカウントを選んでください');
                return;
              }
              setAddError(undefined);
              const ok = await run(`add-${pool.id}`, '/admin/pools?addAccount', {
                data: { poolId: pool.id, lineAccountId: adding },
                success: 'アカウントをプールに追加しました',
              });
              if (ok) setAdding('');
            }}
          >
            <Select
              label="アカウントを追加"
              placeholder={candidates.length === 0 ? '追加できるアカウントはありません' : '選択してください'}
              options={candidates.map((a) => ({ value: a.id, label: a.isActive ? a.name : `${a.name}（無効）` }))}
              value={adding}
              disabled={candidates.length === 0}
              onChange={(e) => setAdding(e.target.value)}
              error={addError}
            />
            <Button type="submit" variant="secondary" disabled={candidates.length === 0} loading={pending === `add-${pool.id}`}>
              追加する
            </Button>
          </form>
        )}
      </div>
    </Card>
  );
}

export default function PoolsPage({ pools, accounts, base, canEdit }: Props) {
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Pool | null>(null);
  const [removing, setRemoving] = useState<{ pool: Pool; account: PoolAccount } | null>(null);
  const page = useSettingsAction();

  return (
    <div className="lc-stack">
      <PageHeader
        title="プール管理"
        description="公開 URL「/pool/スラッグ」から来た友だち追加を、プールに入れたアカウントへ振り分けます。全アカウント共通の設定です。"
        meta={`${pools.length} プール`}
        actions={
          canEdit ? (
            <Button icon="plus" onClick={() => setCreating(true)}>
              新規プール
            </Button>
          ) : undefined
        }
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!canEdit && <p className="lc-text-muted">プールの作成と変更は、オーナーと管理者だけができます。</p>}
      {pools.length === 0 ? (
        <EmptyState
          title="プールがありません"
          description="アカウントを登録すると、既定のプール（main）が作られます。"
        />
      ) : (
        <div className="lc-stack">
          {pools.map((pool) => (
            <PoolCard
              key={pool.id}
              pool={pool}
              accounts={accounts}
              base={base}
              canEdit={canEdit}
              run={page.run}
              pending={page.pending}
              onDelete={() => setDeleting(pool)}
              onRemove={(account) => setRemoving({ pool, account })}
            />
          ))}
        </div>
      )}
      {creating && <CreatePoolDialog accounts={accounts} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={deleting !== null}
        title="プールを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await page.run('delete', '/admin/pools?delete', { data: { id: deleting.id }, success: `「${deleting.name}」を削除しました` });
          setDeleting(null);
        }}
      >
        <p>「{deleting?.name}」を削除します。この操作は取り消せません。公開 URL からの友だち追加は振り分けられなくなります。</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={removing !== null}
        title="アカウントを外しますか？"
        confirmLabel="外す"
        danger
        pending={page.pending === 'remove'}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await page.run('remove', '/admin/pools?removeAccount', {
            data: { poolId: removing.pool.id, poolAccountId: removing.account.id },
            success: `${removing.account.accountName} をプールから外しました`,
          });
          setRemoving(null);
        }}
      >
        <p>
          {removing?.account.accountName} を「{removing?.pool.name}」の振り分け先から外します。一時的に止めるだけなら「一時停止」を使ってください。
        </p>
      </ConfirmDialog>
    </div>
  );
}
