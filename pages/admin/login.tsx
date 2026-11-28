// /admin/login。管理画面へのログイン。枠（サイドバー）は付けない。
// 送信先は login.server.ts の action（フィールド apiKey と next）。キーの誤りは欄の下に、設定の誤り（cookie が届かない構成）は上の帯に出す。
// Void の <Form> は誤りの文を自分でも描くので使わず、useForm の form.post を素の form の action に渡す。
import { useForm } from '@void/react';
import { Button, Notification, TextField } from '../../src/ui';
import type { Props } from './login.server';

export const layout = 'bare';

export default function LoginPage({ next }: Props) {
  const form = useForm('/admin/login', { apiKey: '', next }, { throwOnError: false });
  const fieldError = form.errors.apiKey;
  const formError = form.error?.message;
  return (
    <div className="lc-auth">
      <main className="lc-auth__panel" id="main">
        <p className="lc-auth__brand">LINE CAST</p>
        <h1 className="lc-auth__title">管理画面にログイン</h1>
        {(fieldError || formError) && (
          <Notification type="error" title="ログインできませんでした">
            <p>{formError ?? '入力欄の下の説明を確かめてください。'}</p>
          </Notification>
        )}
        <form action={form.post} aria-busy={form.pending} className="lc-stack" noValidate>
          <TextField
            label="API キー"
            name="apiKey"
            type="password"
            required
            autoComplete="off"
            spellCheck={false}
            hint="管理者から受け取った API キーを入力してください。"
            value={form.data.apiKey}
            onChange={(e) => form.setData('apiKey', e.target.value)}
            error={fieldError}
          />
          <Button type="submit" size="lg" fullWidth loading={form.pending} loadingText="確認中">
            ログイン
          </Button>
        </form>
        <p className="lc-auth__note">
          キーはこのブラウザに保存されません。ログインすると、HttpOnly のセッション Cookie が発行されます。
        </p>
      </main>
    </div>
  );
}
