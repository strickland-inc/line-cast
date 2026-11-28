// 設定の画面で、ボタンから page action を呼び、action が shared に置いた結果も受け取る小さな道具。
// 結果のキーは src/server/platform/admin-views.ts の SETTINGS_RESULT_KEY と同じ。
import { action } from '@void/react';
import { useCallback, useState } from 'react';
import { actionErrorText, type PageNotice } from '../booking';

export const SETTINGS_RESULT_KEY = 'settingsResult';

export interface SettingsRunOptions {
  data?: Record<string, unknown>;
  /** 成功したときに出す文。省くと何も出さない */
  success?: string;
}

export function useSettingsAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);

  /** 成功なら `{ result }`（action が置いた値）、失敗なら null を返し、文は notice に入る */
  const run = useCallback(async (key: string, url: string, options: SettingsRunOptions = {}): Promise<{ result: unknown } | null> => {
    setPending(key);
    setNotice(null);
    try {
      const res = await action(url as never, { data: options.data } as never);
      if (!res.ok) {
        setNotice({ type: 'error', text: actionErrorText(res.error) });
        return null;
      }
      if (options.success) setNotice({ type: 'success', text: options.success });
      const shared = (res.pageData as { shared?: Record<string, unknown> } | undefined)?.shared;
      return { result: shared?.[SETTINGS_RESULT_KEY] };
    } catch (error) {
      setNotice({ type: 'error', text: actionErrorText(error) });
      return null;
    } finally {
      setPending(null);
    }
  }, []);

  return { run, pending, notice, setNotice, clearNotice: () => setNotice(null) };
}
