import { useForm } from '@void/react';
import { Button } from '../../Button';
import { Fieldset, Textarea, TextField } from '../../form';
import { ActionForm, renderFormError } from '../../booking';
import { SetupUrls } from './SetupUrls';

const DEFAULTS = {
  name: '',
  channelId: '',
  channelAccessToken: '',
  channelSecret: '',
  loginChannelId: '',
  loginChannelSecret: '',
  liffId: '',
  ogSiteName: '',
  ogDefaultDescription: '',
  ogDefaultImageUrl: '',
};

type Key = keyof typeof DEFAULTS;

/**
 * LINE アカウントの登録（owner だけに出す）。Messaging API の3項目とアカウント名は必須。
 * LINE Login・LIFF・リンクプレビューは任意で、折りたたみの中に置く。
 */
export function CreateAccountForm({ base, onCancel, onCreated }: { base: string; onCancel: () => void; onCreated: () => void }) {
  const form = useForm('/admin/accounts?create', DEFAULTS as never, { throwOnError: false, onSuccess: onCreated });
  const data = form.data as Record<Key, string>;
  const errors = form.errors as Partial<Record<Key, string>>;
  const set = (key: Key, value: string) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const field = (key: Key) => ({
    name: key,
    value: data[key] ?? '',
    error: errors[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  });

  return (
    <ActionForm form={form} className="lc-stack lc-stack--sm" noValidate renderError={renderFormError('登録できませんでした')}>
      <TextField label="アカウント名" required hint="管理画面の中で使う名前です（例: 本店）。" {...field('name')} />
      <Fieldset label="Messaging API" required hint="LINE Developers の Messaging API チャネルの値を入れます。">
        <TextField label="Channel ID" required inputMode="numeric" autoComplete="off" spellCheck={false} {...field('channelId')} />
        <TextField label="Channel Access Token（長期）" required type="password" autoComplete="off" spellCheck={false} {...field('channelAccessToken')} />
        <TextField label="Channel Secret" required type="password" autoComplete="off" spellCheck={false} {...field('channelSecret')} />
      </Fieldset>
      <details className="lc-account-details">
        <summary>LINE Login（任意）</summary>
        <div className="lc-stack lc-stack--sm">
          <p className="lc-text-muted">友だち追加の流入計測と LIFF のログインに使います。Channel ID と Channel Secret は組で入れます。</p>
          <TextField label="LINE Login の Channel ID" inputMode="numeric" autoComplete="off" {...field('loginChannelId')} />
          <TextField label="LINE Login の Channel Secret" type="password" autoComplete="off" {...field('loginChannelSecret')} />
        </div>
      </details>
      <details className="lc-account-details">
        <summary>LIFF（任意）</summary>
        <TextField label="LIFF ID" hint="例: 1650000000-AbCdEfGh" autoComplete="off" {...field('liffId')} />
      </details>
      <details className="lc-account-details">
        <summary>リンクプレビューの初期値（任意）</summary>
        <div className="lc-stack lc-stack--sm">
          <TextField label="サイト名（og:site_name）" {...field('ogSiteName')} />
          <Textarea label="説明文" rows={3} hint="200字まで" maxLength={200} {...field('ogDefaultDescription')} />
          <TextField label="画像の URL" type="url" hint="https:// で始まる画像の URL" {...field('ogDefaultImageUrl')} />
        </div>
      </details>
      <div className="lc-account-setup">
        <h3 className="lc-account-card__heading">LINE Developers に登録する URL</h3>
        <SetupUrls base={base} liffId={data.liffId || null} />
      </div>
      <div className="lc-cluster lc-cluster--sm">
        <Button variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
        <Button type="submit" loading={form.pending}>
          登録する
        </Button>
      </div>
    </ActionForm>
  );
}
