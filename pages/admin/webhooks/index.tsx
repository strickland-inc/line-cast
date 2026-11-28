// /admin/webhooks。受信と送信の Webhook の管理。
// owner と admin だけ（loader が先頭で確かめる）。シークレットは作成と設定の直後に一度だけ見せる。
import '../../../src/styles/pages/analytics.css';
import '../../../src/styles/pages/webhooks.css';
import { useState } from 'react';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Notification,
  PageHeader,
  Tabs,
  type TabItem,
} from '../../../src/ui';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { PromptTemplates } from '../../../src/ui/analytics/PromptTemplates';
import { IssuedSecretDialog, SecretDialog, WebhookCreateForm, type SecretTarget } from '../../../src/ui/automation/WebhookForms';
import { IncomingTable, OutgoingTable, type WebhookKind } from '../../../src/ui/automation/WebhookTables';
import { WEBHOOK_PROMPTS } from '../../../src/ui/automation/prompts';
import { useWebhookAction, type IssuedSecret } from '../../../src/ui/automation/useWebhookAction';
import type { Props } from './index.server';

type Incoming = Props['incoming'][number];
type Outgoing = Props['outgoing'][number];
type DeleteTarget = { kind: WebhookKind; id: string; name: string };

export default function WebhooksPage({ incoming, outgoing, loadFailed, tab: initialTab }: Props) {
  const [tab, setTab] = useState<WebhookKind>(initialTab);
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<IssuedSecret | null>(null);
  const [secretTarget, setSecretTarget] = useState<SecretTarget | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const form = useWebhookAction();
  const secret = useWebhookAction();
  const row = useWebhookAction();

  const changeTab = (id: string) => {
    setTab(id === 'outgoing' ? 'outgoing' : 'incoming');
    setCreating(false);
    form.reset();
    row.reset();
    setMessage(null);
  };

  const toggle = async (kind: WebhookKind, target: { id: string; name: string }, next: boolean) => {
    setMessage(null);
    const result = await row.run(`toggle:${target.id}`, 'setActive', { kind, id: target.id, isActive: next });
    if (result.ok) setMessage(`「${target.name}」を${next ? '有効' : '無効'}にしました。`);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setMessage(null);
    const result = await row.run(`delete:${deleting.id}`, 'delete', { kind: deleting.kind, id: deleting.id });
    if (result.ok) setMessage(`「${deleting.name}」を削除しました。`);
    setDeleting(null);
  };

  const incomingActions = {
    pending: row.pending,
    onToggle: (r: Incoming, next: boolean) => void toggle('incoming', r, next),
    onSecret: (r: Incoming) => {
      row.reset();
      setSecretTarget({ kind: 'incoming', id: r.id, name: r.name, hasSecret: r.hasSecret });
    },
    onDelete: (r: Incoming) => setDeleting({ kind: 'incoming', id: r.id, name: r.name }),
  };
  const outgoingActions = {
    pending: row.pending,
    onToggle: (r: Outgoing, next: boolean) => void toggle('outgoing', r, next),
    onSecret: (r: Outgoing) => {
      row.reset();
      setSecretTarget({ kind: 'outgoing', id: r.id, name: r.name, hasSecret: r.hasSecret });
    },
    onDelete: (r: Outgoing) => setDeleting({ kind: 'outgoing', id: r.id, name: r.name }),
  };

  const tabs: TabItem[] = [
    {
      id: 'incoming',
      label: '受信',
      badge: incoming.length,
      panel:
        incoming.length === 0 ? (
          <EmptyState
            title="受信Webhookがありません"
            description="外部サービスから LINE CAST へ通知を受けるときに作成します。"
            headingLevel={3}
          />
        ) : (
          <IncomingTable rows={incoming} actions={incomingActions} />
        ),
    },
    {
      id: 'outgoing',
      label: '送信',
      badge: outgoing.length,
      panel:
        outgoing.length === 0 ? (
          <EmptyState
            title="送信Webhookがありません"
            description="友だち追加などのイベントを外部の URL へ通知するときに作成します。"
            headingLevel={3}
          />
        ) : (
          <OutgoingTable rows={outgoing} actions={outgoingActions} />
        ),
    },
  ];

  const created = (result: IssuedSecret | null) => {
    setCreating(false);
    form.reset();
    setMessage(null);
    setIssued(result);
  };

  return (
    <div className="lc-an-page">
      <PageHeader
        title="Webhook"
        description="外部サービスから受ける受信 Webhook と、外部へ通知する送信 Webhook の管理"
        meta="全アカウント共通の設定です。操作できるのはオーナーと管理者です。"
        actions={
          <>
            <PromptTemplates prompts={WEBHOOK_PROMPTS} />
            <Button
              icon="plus"
              aria-expanded={creating}
              aria-controls="webhook-create"
              onClick={() => {
                form.reset();
                setCreating((v) => !v);
              }}
            >
              新規Webhook
            </Button>
          </>
        }
      />

      {message && <Notification type="success" title={message} onDismiss={() => setMessage(null)} />}
      {row.error && (
        <Notification type="error" title="操作できませんでした" onDismiss={row.reset}>
          <p>{row.error}</p>
        </Notification>
      )}

      {creating && (
        <div id="webhook-create">
          <WebhookCreateForm key={tab} kind={tab} action={form} onCreated={created} onCancel={() => setCreating(false)} />
        </div>
      )}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="Webhook を読み込めませんでした" />
      ) : (
        <>
          <Tabs label="Webhook の種類" tabs={tabs} selectedId={tab} onSelect={changeTab} />
          <Card title="受信の署名の付け方" headingLevel={2}>
            <ul className="lc-wh-notes" role="list">
              <li>
                送り手は <code className="lc-wh-mono">X-Webhook-Timestamp</code>（UNIX 秒）と <code className="lc-wh-mono">X-Webhook-Signature</code>
                を付けて、エンドポイント URL へ POST します。
              </li>
              <li>
                署名は、シークレットを鍵にした HMAC-SHA256 の16進です。対象は <code className="lc-wh-mono">&lt;タイムスタンプ&gt;.&lt;本文そのまま&gt;</code>。
                タイムスタンプが現在時刻の前後5分を過ぎた要求は拒みます。
              </li>
              <li>タイムスタンプの無い今の送り手（本文だけに署名）も受けますが、同じ署名の24時間以内の再送は処理しません。</li>
            </ul>
          </Card>
        </>
      )}

      <SecretDialog
        target={secretTarget}
        action={secret}
        onClose={() => setSecretTarget(null)}
        onSaved={(result) => {
          setSecretTarget(null);
          setMessage(null);
          setIssued(result);
        }}
      />
      <IssuedSecretDialog issued={issued} onClose={() => setIssued(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title="Webhookを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={row.pending !== null && row.pending.startsWith('delete:')}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>
          「{deleting?.name}」を削除します。
          {deleting?.kind === 'incoming' ? 'この受け口への送信は、以後すべて拒まれます。' : 'この URL への通知は、以後行われません。'}
          この操作は取り消せません。
        </p>
      </ConfirmDialog>
    </div>
  );
}
