import { action } from '@void/react';
import { useCallback, useState } from 'react';
import { actionErrorText, type PageNotice } from '../booking';

export const SETTINGS_RESULT_KEY = 'settingsResult';

export interface SettingsRunOptions {
  data?: Record<string, unknown>;
  success?: string;
}

export function useSettingsAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);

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
