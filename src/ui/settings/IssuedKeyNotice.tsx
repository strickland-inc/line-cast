import { useShared } from '@void/react';
import { useState } from 'react';
import { Notification } from '../feedback';
import { CopyField } from '../booking';
import { SETTINGS_RESULT_KEY } from './useSettingsAction';

interface IssuedKey {
  kind: 'apiKey';
  staffName: string;
  apiKey: string;
}

/** The value a page action left in shared data (see src/server/platform/admin-views.ts). */
export function useSettingsResult<T>(): T | null {
  const shared = useShared() as Record<string, unknown> | undefined;
  return (shared?.[SETTINGS_RESULT_KEY] as T | undefined) ?? null;
}

/**
 * Shows an API key issued by the last action, once. It disappears on 「閉じる」
 * and on the next page load (the key is never sent again).
 */
export function IssuedKeyNotice() {
  const result = useSettingsResult<IssuedKey>();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!result || result.kind !== 'apiKey' || dismissed === result.apiKey) return null;
  return (
    <Notification type="success" title="API キーが発行されました" onDismiss={() => setDismissed(result.apiKey)}>
      <p>
        {result.staffName ? `${result.staffName} さんの` : ''}API キーです。この画面を離れると二度と表示されないため、今コピーして本人へ安全な方法で渡してください。
      </p>
      <CopyField label="API キー" value={result.apiKey} />
    </Notification>
  );
}
