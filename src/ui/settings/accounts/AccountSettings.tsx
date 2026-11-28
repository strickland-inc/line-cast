import { useState } from 'react';
import { Button } from '../../Button';
import { Notification } from '../../feedback';
import { Select, TextField } from '../../form';
import { callAccountsAction } from './useAccountsAction';

/** 国・地域の候補（値は ISO 3166-1 の2字） */
export const COUNTRY_OPTIONS = [
  { value: 'JP', label: '日本' },
  { value: 'TW', label: '台湾' },
  { value: 'TH', label: 'タイ' },
  { value: 'KR', label: '韓国' },
  { value: 'US', label: 'アメリカ' },
  { value: 'ID', label: 'インドネシア' },
] as const;

const OTHER = '__other__';

export function countryLabel(code: string | null): string {
  if (!code) return '未設定';
  return COUNTRY_OPTIONS.find((o) => o.value === code)?.label ?? code;
}

/** アカウントの国・地域と役割（例: 本店 / プロモ / 実験）。「設定を保存」で送る */
export function AccountSettings({ accountId, country, role }: { accountId: string; country: string | null; role: string | null }) {
  const known = !country || COUNTRY_OPTIONS.some((o) => o.value === country);
  const [choice, setChoice] = useState(known ? (country ?? '') : OTHER);
  const [other, setOther] = useState(known ? '' : (country ?? ''));
  const [roleText, setRoleText] = useState(role ?? '');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const save = async () => {
    setSaving(true);
    setResult(null);
    const outcome = await callAccountsAction('settings', { id: accountId, country: choice === OTHER ? other.trim() : choice, role: roleText.trim() });
    setSaving(false);
    setResult(outcome.ok ? { type: 'success', text: '設定を保存しました' } : { type: 'error', text: outcome.error ?? '保存できませんでした' });
  };

  return (
    <div className="lc-account-card__section">
      <h3 className="lc-account-card__heading">
        アカウント設定
      </h3>
      <div className="lc-stack lc-stack--sm">
          <div className="lc-account-settings__row">
            <Select
              label="国・地域"
              placeholder="未設定"
              options={[...COUNTRY_OPTIONS.map((o) => ({ value: o.value, label: o.label })), { value: OTHER, label: 'その他' }]}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            />
            {choice === OTHER && <TextField label="国・地域（その他）" hint="例: VN" value={other} onChange={(e) => setOther(e.target.value)} />}
            <TextField label="役割" hint="例: 本店 / プロモ / 実験" value={roleText} onChange={(e) => setRoleText(e.target.value)} />
          </div>
          <div>
            <Button variant="secondary" size="sm" loading={saving} onClick={save}>
              設定を保存
            </Button>
          </div>
          {result && (
            <Notification type={result.type} title={result.type === 'success' ? '保存しました' : '保存できませんでした'} headingLevel={4} onDismiss={() => setResult(null)}>
              <p>{result.text}</p>
            </Notification>
          )}
      </div>
    </div>
  );
}
