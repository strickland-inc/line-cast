import { useState } from 'react';
import { Button } from '../../Button';
import { TextField } from '../../form';
import { callAccountsAction, type AccountsActionName } from './useAccountsAction';

function DomainField({ label, hint, initial, actionName }: { label: string; hint: string; initial: string; actionName: AccountsActionName }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const outcome = await callAccountsAction(actionName, { value });
    setSaving(false);
    if (!outcome.ok) {
      setError(outcome.error ?? '保存できませんでした');
      return;
    }
    setValue((v) => v.trim().replace(/\/$/, ''));
    setSaved(true);
    window.setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="lc-account-domain">
      <TextField label={label} hint={hint} type="url" inputMode="url" placeholder="https://" value={value} error={error ?? undefined} onChange={(e) => setValue(e.target.value)} />
      <div className="lc-cluster lc-cluster--sm">
        <Button variant="secondary" size="sm" loading={saving} onClick={save}>
          保存
        </Button>
        <span role="status" aria-live="polite">
          {saved ? '保存しました' : ''}
        </span>
      </div>
    </div>
  );
}

/** 全アカウント共通の短縮リンクのドメイン。末尾の / は保存のときに外す。空にすると既定（Worker の URL）に戻る */
export function LinkDomainSettings({ linkBaseUrl, trackedLinkBaseUrl }: { linkBaseUrl: string; trackedLinkBaseUrl: string }) {
  return (
    <section className="lc-card" aria-labelledby="global-settings">
      <div className="lc-card__header">
        <h2 className="lc-card__title" id="global-settings">
          グローバル設定
        </h2>
      </div>
      <div className="lc-card__body lc-stack lc-stack--sm">
        <p className="lc-text-muted">全アカウントに共通の設定です。空にすると、この Worker の URL を使います。</p>
        <DomainField
          label="アフィリリンクドメイン（全アカウント共通）"
          hint="アフィリエイトのリンク（/r/…）に使うドメイン。例: https://go.example.com"
          initial={linkBaseUrl}
          actionName="linkBaseUrl"
        />
        <DomainField
          label="メッセージ内リンクの短縮ドメイン（全アカウント共通）"
          hint="メッセージの中の計測リンク（/t/…）に使うドメイン。"
          initial={trackedLinkBaseUrl}
          actionName="trackedLinkBaseUrl"
        />
      </div>
    </section>
  );
}
