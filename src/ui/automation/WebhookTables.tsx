// 受信と送信の Webhook の表。シークレットは「設定済み / 未設定」だけを出し、値は出さない。
// 状態の Switch は、シークレット未設定や URL が https でない行を有効にできない（理由を文で添える）。
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { StatusBadge } from '../feedback';
import { Switch } from '../form';
import { formatDate } from '../analytics/format';
import type { IncomingWebhookView, OutgoingWebhookView } from '../../server/webhooks/admin-views';
import { CopyButton } from './CopyButton';

export type WebhookKind = 'incoming' | 'outgoing';

export interface WebhookRowActions<Row> {
  /** 動いている操作の印（`<操作>:<id>`）。同じ行のボタンを止める */
  pending: string | null;
  onToggle: (row: Row, next: boolean) => void;
  onSecret: (row: Row) => void;
  onDelete: (row: Row) => void;
}

function SecretCell({ name, hasSecret, disabled, onClick }: { name: string; hasSecret: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <span className="lc-wh-secret-cell">
      <StatusBadge tone={hasSecret ? 'success' : 'warning'} icon={hasSecret ? 'check' : 'warning'}>
        {hasSecret ? '設定済み' : '未設定'}
      </StatusBadge>
      <Button variant="tertiary" size="sm" icon="edit" disabled={disabled} onClick={onClick} aria-label={`「${name}」のシークレットを${hasSecret ? '更新' : '設定'}`}>
        {hasSecret ? '更新' : '設定'}
      </Button>
    </span>
  );
}

function StateCell({
  name,
  checked,
  blockedReason,
  disabled,
  onChange,
}: {
  name: string;
  checked: boolean;
  /** 有効にできない理由。あれば、無効の行で Switch を止めて文を出す */
  blockedReason: string | null;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  const blocked = !checked && blockedReason !== null;
  return (
    <span className="lc-wh-state">
      <Switch
        label={<span className="lc-visually-hidden">「{name}」を有効にする</span>}
        checked={checked}
        onChange={onChange}
        disabled={disabled || blocked}
        onText="有効"
        offText="無効"
      />
      {blocked && <span className="lc-wh-state__reason">{blockedReason}</span>}
    </span>
  );
}

function DeleteButton({ name, disabled, onClick }: { name: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button variant="tertiary" size="sm" icon="trash" disabled={disabled} onClick={onClick} aria-label={`「${name}」を削除`}>
      削除
    </Button>
  );
}

export function IncomingTable({ rows, actions }: { rows: IncomingWebhookView[]; actions: WebhookRowActions<IncomingWebhookView> }) {
  const busy = (row: IncomingWebhookView) => actions.pending?.endsWith(`:${row.id}`) ?? false;
  const columns: DataTableColumn<IncomingWebhookView>[] = [
    { key: 'name', header: '名前', rowHeader: true, cell: (r) => <span className="lc-wh-name">{r.name}</span> },
    { key: 'sourceType', header: 'ソース', cell: (r) => <span className="lc-wh-mono lc-wh-nowrap">{r.sourceType}</span> },
    {
      key: 'url',
      header: 'エンドポイント URL',
      cell: (r) => (
        <span className="lc-wh-url">
          <code className="lc-wh-mono lc-wh-break">{r.receiveUrl}</code>
          <CopyButton value={r.receiveUrl} aria-label={`「${r.name}」のエンドポイント URL をコピー`}>
            コピー
          </CopyButton>
        </span>
      ),
    },
    {
      key: 'secret',
      header: 'シークレット',
      cell: (r) => <SecretCell name={r.name} hasSecret={r.hasSecret} disabled={busy(r)} onClick={() => actions.onSecret(r)} />,
    },
    {
      key: 'state',
      header: '状態',
      cell: (r) => (
        <StateCell
          name={r.name}
          checked={r.isActive}
          blockedReason={r.hasSecret ? null : 'シークレットを設定すると有効にできます'}
          disabled={busy(r)}
          onChange={(next) => actions.onToggle(r, next)}
        />
      ),
    },
    { key: 'createdAt', header: '作成日', cell: (r) => <span className="lc-wh-nowrap">{formatDate(r.createdAt)}</span> },
    { key: 'actions', header: '操作', cell: (r) => <DeleteButton name={r.name} disabled={busy(r)} onClick={() => actions.onDelete(r)} /> },
  ];
  return <DataTable caption={`受信 Webhook の一覧（${rows.length}件）`} columns={columns} rows={rows} rowKey={(r) => r.id} />;
}

export function OutgoingTable({ rows, actions }: { rows: OutgoingWebhookView[]; actions: WebhookRowActions<OutgoingWebhookView> }) {
  const busy = (row: OutgoingWebhookView) => actions.pending?.endsWith(`:${row.id}`) ?? false;
  const blockedReason = (r: OutgoingWebhookView) =>
    !r.urlIsHttps ? 'URL を作り直すと有効にできます' : !r.hasSecret ? 'シークレットを設定すると有効にできます' : null;
  const columns: DataTableColumn<OutgoingWebhookView>[] = [
    { key: 'name', header: '名前', rowHeader: true, cell: (r) => <span className="lc-wh-name">{r.name}</span> },
    {
      key: 'url',
      header: 'URL',
      cell: (r) => (
        <span className="lc-wh-url">
          <code className="lc-wh-mono lc-wh-break">{r.url}</code>
          {!r.urlIsHttps && <StatusBadge tone="danger">https://の完全なURLに作り直してください</StatusBadge>}
        </span>
      ),
    },
    {
      key: 'events',
      header: 'イベントタイプ',
      cell: (r) =>
        r.eventTypes.length === 0 ? (
          <span className="lc-text-muted">なし</span>
        ) : (
          <ul className="lc-wh-chips" role="list">
            {r.eventTypes.map((type) => (
              <li key={type}>
                <StatusBadge tone="info" icon="dot">
                  {type === '*' ? 'すべて（*）' : type}
                </StatusBadge>
              </li>
            ))}
          </ul>
        ),
    },
    {
      key: 'secret',
      header: 'シークレット',
      cell: (r) => <SecretCell name={r.name} hasSecret={r.hasSecret} disabled={busy(r)} onClick={() => actions.onSecret(r)} />,
    },
    {
      key: 'state',
      header: '状態',
      cell: (r) => (
        <StateCell name={r.name} checked={r.isActive} blockedReason={blockedReason(r)} disabled={busy(r)} onChange={(next) => actions.onToggle(r, next)} />
      ),
    },
    { key: 'createdAt', header: '作成日', cell: (r) => <span className="lc-wh-nowrap">{formatDate(r.createdAt)}</span> },
    { key: 'actions', header: '操作', cell: (r) => <DeleteButton name={r.name} disabled={busy(r)} onClick={() => actions.onDelete(r)} /> },
  ];
  return <DataTable caption={`送信 Webhook の一覧（${rows.length}件）`} columns={columns} rows={rows} rowKey={(r) => r.id} />;
}
