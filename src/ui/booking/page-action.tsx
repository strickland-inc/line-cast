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
  /** Text shown when the action succeeds. Omit to show nothing. */
  success?: string;
}

/** The message of a failed action, in words the page can show. */
export function actionErrorText(error: unknown, fallback = '操作を完了できませんでした'): string {
  if (isVoidActionError(error)) {
    if (error.status === 403) return 'この操作をする権限がありません';
    if (error.status >= 500) return fallback;
    return error.message || fallback;
  }
  return fallback;
}

/**
 * Runs a page action without a form (buttons in tables, confirm dialogs).
 * `pending` holds the key of the running action so only its button spins.
 * The result goes to `notice`, shown with `<PageNoticeBanner>`.
 */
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

/**
 * For `<Form renderError>`. The Form already wraps it in `role="alert"`,
 * so the banner itself is not a live region.
 */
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
