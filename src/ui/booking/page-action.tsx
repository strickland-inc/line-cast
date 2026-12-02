import { action, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';
import { Notification } from '../feedback';

export interface PageNotice {
  type: 'success' | 'error';
  text: string;
}

export interface RunOptions {
  data?: Record<string, unknown>;
  params?: Record<string, string>;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  success?: string;
}

export function actionErrorText(error: unknown, fallback = '操作を完了できませんでした'): string {
  if (isVoidActionError(error)) {
    if (error.status === 403) return 'この操作をする権限がありません';
    if (error.status >= 500) return fallback;
    return error.message || fallback;
  }
  return fallback;
}

export function usePageAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);

  const run = useCallback(async (key: string, url: string, options: RunOptions = {}): Promise<boolean> => {
    setPending(key);
    setNotice(null);
    try {
      const result = await (action as (u: string, o: unknown) => ReturnType<typeof action>)(url, {
        data: options.data,
        params: options.params,
        method: options.method ?? 'POST',
      });
      if (!result.ok) {
        setNotice({ type: 'error', text: actionErrorText(result.error) });
        return false;
      }
      if (options.success) setNotice({ type: 'success', text: options.success });
      return true;
    } catch (error) {
      setNotice({ type: 'error', text: actionErrorText(error) });
      return false;
    } finally {
      setPending(null);
    }
  }, []);

  return { run, pending, notice, setNotice, clearNotice: () => setNotice(null) };
}

export function renderFormError(title = '保存できませんでした') {
  return (error: unknown) => (
    <Notification type="error" announce="none" title={title} headingLevel={3}>
      <p>{actionErrorText(error)}</p>
    </Notification>
  );
}

export function PageNoticeBanner({ notice, onDismiss }: { notice: PageNotice | null; onDismiss: () => void }) {
  if (!notice) return null;
  return (
    <Notification
      type={notice.type}
      title={notice.type === 'success' ? '完了しました' : '操作を完了できませんでした'}
      onDismiss={onDismiss}
    >
      <p>{notice.text}</p>
    </Notification>
  );
}
