import { useForm } from '@void/react';
import type { AdminAccountItem } from '../../../server/accounts/admin-views';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Fieldset, Textarea, TextField } from '../../form';
import { ActionForm, renderFormError } from '../../booking';

/**
 * アカウントの編集。Channel ID は変えられない。トークンと Secret は空欄なら変えない（owner だけに出す）。
 * LINE Login・LIFF・リンクプレビューは空にすると消す。Login の Channel ID を消すと Secret も一緒に消える。
 * 何も変えていなければ、送らずに閉じる。
 */
export function EditAccountDialog({
  account,
  canChangeCredentials,
  onClose,
}: {
  account: AdminAccountItem;
  canChangeCredentials: boolean;
  onClose: () => void;
}) {
  const form = useForm(
    '/admin/accounts?update',
    {
      id: account.id,
      name: account.name,
      channelAccessToken: '',
      channelSecret: '',
      loginChannelId: account.loginChannelId ?? '',
      loginChannelSecret: '',
      liffId: account.liffId ?? '',
      ogSiteName: account.ogSiteName ?? '',
      ogDefaultDescription: account.ogDefaultDescription ?? '',
      ogDefaultImageUrl: account.ogDefaultImageUrl ?? '',
    } as never,
    { throwOnError: false, onSuccess: onClose },
  );
  const data = form.data as Record<string, string>;
  const errors = form.errors as Record<string, string | undefined>;
  const set = (key: string, value: string) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const field = (key: string) => ({
    name: key,
    value: data[key] ?? '',
    error: errors[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  });
  const formId = `edit-account-${account.id}`;

  return (
    <Dialog
      open
      onClose={onClose}
      title="アカウントを編集"
      description={`「${account.name}」の設定を変えます。`}
      size="lg"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          {form.hasChanges ? (
            <Button type="submit" form={formId} loading={form.pending}>
              保存する
            </Button>
          ) : (
            <Button onClick={onClose}>保存する</Button>
          )}
        </>
      }
    >
      <ActionForm form={form} id={formId} className="lc-stack lc-stack--sm" noValidate renderError={renderFormError()}>
        <input type="hidden" name="id" value={account.id} />
        <TextField label="アカウント名" required {...field('name')} />
        <TextField label="Channel ID" value={account.channelId} readOnly hint="Channel ID は変えられません。" />
        {canChangeCredentials ? (
          <Fieldset label="Messaging API の資格情報" hint="空欄のままなら変えません。">
            <TextField label="Channel Access Token（長期）" type="password" autoComplete="new-password" spellCheck={false} {...field('channelAccessToken')} />
            <TextField label="Channel Secret" type="password" autoComplete="new-password" spellCheck={false} {...field('channelSecret')} />
          </Fieldset>
        ) : (
          <p className="lc-text-muted">Channel Access Token と Channel Secret の変更は、オーナーだけができます。</p>
        )}
        <Fieldset label="LINE Login" hint="Channel ID を空にすると、Channel Secret も一緒に消えます。">
          <TextField label="LINE Login の Channel ID" inputMode="numeric" autoComplete="off" {...field('loginChannelId')} />
          <TextField
            label="LINE Login の Channel Secret"
            type="password"
            autoComplete="new-password"
            hint={account.hasLoginChannelSecret ? '設定済みです。空欄のままなら変えません。' : '未設定です。'}
            {...field('loginChannelSecret')}
          />
        </Fieldset>
        <TextField label="LIFF ID" autoComplete="off" hint="空にすると消します。" {...field('liffId')} />
        <Fieldset label="リンクプレビューの初期値">
          <TextField label="サイト名（og:site_name）" {...field('ogSiteName')} />
          <Textarea label="説明文" rows={3} hint="200字まで" maxLength={200} {...field('ogDefaultDescription')} />
          <TextField label="画像の URL" type="url" {...field('ogDefaultImageUrl')} />
        </Fieldset>
      </ActionForm>
    </Dialog>
  );
}
