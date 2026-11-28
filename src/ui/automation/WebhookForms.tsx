// 受信と送信の Webhook の作成フォーム、シークレットの設定と更新のダイアログ、シークレットを一度だけ見せるダイアログ。
// 誤りはサーバーが欄ごとの文で返し、欄の下に出す。
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { Notification } from '../feedback';
import { TextField } from '../form';
import { Card } from '../layout';
import { CopyField } from '../analytics/CopyField';
import { SecretField } from './SecretField';
import type { IssuedSecret, useWebhookAction } from './useWebhookAction';
import type { WebhookKind } from './WebhookTables';

type Action = ReturnType<typeof useWebhookAction>;

export interface CreateFormProps {
  kind: WebhookKind;
  action: Action;
  onCreated: (issued: IssuedSecret | null) => void;
  onCancel: () => void;
}

export function WebhookCreateForm({ kind, action, onCreated, onCancel }: CreateFormProps) {
  const [name, setName] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [url, setUrl] = useState('');
  const [eventTypes, setEventTypes] = useState('');
  const [secret, setSecret] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const incoming = kind === 'incoming';
  const { fieldErrors } = action;

  // 開いたら、最初の欄へフォーカスを移す
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const data = incoming ? { kind, name, sourceType, secret } : { kind, name, url, eventTypes, secret };
    const result = await action.run('create', 'create', data);
    if (result.ok) onCreated(result.issued);
  };

  return (
    <div ref={root}>
      <Card title={incoming ? '受信 Webhook を作成' : '送信 Webhook を作成'} headingLevel={2}>
        <form className="lc-wh-form" onSubmit={submit} noValidate>
          {action.error && (
            <Notification type="error" title="作成できませんでした" headingLevel={3}>
              <p>{action.error}</p>
            </Notification>
          )}
          <div className="lc-wh-form__grid">
            <TextField label="名前" required value={name} onChange={(e) => setName(e.target.value)} error={fieldErrors.name} autoComplete="off" />
            {incoming ? (
              <TextField
                label="ソースタイプ"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                hint="任意。送り手の種類です（例 line）。空なら custom になります。"
                error={fieldErrors.sourceType}
                autoComplete="off"
              />
            ) : (
              <TextField
                label="URL"
                required
                type="url"
                inputMode="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                hint="https:// で始まる完全な URL。"
                error={fieldErrors.url}
                autoComplete="off"
              />
            )}
          </div>
          {!incoming && (
            <TextField
              label="イベントタイプ"
              required
              value={eventTypes}
              onChange={(e) => setEventTypes(e.target.value)}
              hint="カンマ区切り（例 friend.added, message.received）。すべてのイベントは * と入力します。"
              error={fieldErrors.eventTypes}
              autoComplete="off"
            />
          )}
          <SecretField value={secret} onChange={setSecret} error={fieldErrors.secret} />
          <div className="lc-wh-form__actions">
            <Button variant="secondary" onClick={onCancel}>
              キャンセル
            </Button>
            <Button type="submit" loading={action.pending === 'create'}>
              作成する
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export interface SecretTarget {
  kind: WebhookKind;
  id: string;
  name: string;
  hasSecret: boolean;
}

export interface SecretDialogProps {
  target: SecretTarget | null;
  action: Action;
  onClose: () => void;
  onSaved: (issued: IssuedSecret | null) => void;
}

/** シークレットの設定（未設定の行）と更新（設定済みの行）。未設定から設定するときは、同時に有効にする */
export function SecretDialog({ target, action, onClose, onSaved }: SecretDialogProps) {
  const [secret, setSecret] = useState('');
  const { reset } = action;
  const lastId = useRef<string | null>(null);
  useEffect(() => {
    if (target && lastId.current !== target.id) {
      setSecret('');
      reset();
    }
    lastId.current = target?.id ?? null;
  }, [target, reset]);

  const open = target !== null;
  const updating = target?.hasSecret ?? false;
  const formId = 'webhook-secret-form';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const result = await action.run('secret', 'setSecret', { kind: target.kind, id: target.id, secret, activate: !target.hasSecret });
    if (result.ok) onSaved(result.issued);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={updating ? 'シークレットを更新' : 'シークレットを設定'}
      description={
        target
          ? updating
            ? `「${target.name}」のシークレットを新しい値に替えます。送り手にも同じ値を設定し直してください。`
            : `「${target.name}」のシークレットを設定します。設定すると同時に有効になります。`
          : undefined
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={action.pending === 'secret'}>
            {updating ? '更新する' : '設定して有効にする'}
          </Button>
        </>
      }
    >
      <form id={formId} className="lc-wh-form" onSubmit={submit} noValidate>
        {action.error && (
          <Notification type="error" title="保存できませんでした" headingLevel={3}>
            <p>{action.error}</p>
          </Notification>
        )}
        <SecretField value={secret} onChange={setSecret} error={action.fieldErrors.secret} />
      </form>
    </Dialog>
  );
}

export interface IssuedSecretDialogProps {
  issued: IssuedSecret | null;
  onClose: () => void;
}

/** 作成とシークレットの設定のあとに、シークレットを一度だけ見せる。閉じると、この画面からは二度と見えない */
export function IssuedSecretDialog({ issued, onClose }: IssuedSecretDialogProps) {
  return (
    <Dialog
      open={issued !== null}
      onClose={onClose}
      title="シークレットを保存してください"
      description="このシークレットは、閉じると画面に二度と表示されません。今コピーして、送り手の設定に保存してください。"
      actions={<Button onClick={onClose}>保存しました</Button>}
    >
      {issued && (
        <div className="lc-wh-form">
          <p className="lc-wh-issued-name">「{issued.name}」</p>
          <CopyField label="シークレット" value={issued.secret} />
          {issued.receiveUrl && <CopyField label="エンドポイント URL" value={issued.receiveUrl} />}
        </div>
      )}
    </Dialog>
  );
}
