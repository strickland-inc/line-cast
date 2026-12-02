import { action, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';
import { Notification } from '../feedback';

export const DELIVERY_RESULT_KEY = 'deliveryResult';

export interface RunOptions {
  data?: Record<string, unknown>;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  success?: string;
}

export interface RunResult {
  result: unknown;
}

function describe(error: unknown): string {
  if (isVoidActionError(error)) {
    if (error.status === 401) return 'ログインの有効期限が切れました。ログインし直してください。';
    if (error.status === 403) return error.message && /[ぁ-んァ-ン一-龥]/.test(error.message) ? error.message : 'この操作をする権限がありません。';
    if (error.status >= 500) return 'サーバーで問題が起きたため、完了できませんでした。しばらくしてから、もう一度お試しください。';
    if (error.message) return error.message;
  }
  return '通信できませんでした。接続を確かめて、もう一度お試しください。';
}

export function useRunAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = useCallback(async (key: string, url: string, options: RunOptions = {}): Promise<RunResult | null> => {
    setPending(key);
    setError(null);
    setNotice(null);
    try {
      const res = await action(url as never, { data: options.data, method: options.method } as never);
      if (!res.ok) {
        setError(describe(res.error));
        return null;
      }
      if (options.success) setNotice(options.success);
      const shared = (res.pageData as { shared?: Record<string, unknown> } | undefined)?.shared;
      return { result: shared?.[DELIVERY_RESULT_KEY] };
    } catch (e) {
      setError(describe(e));
      return null;
    } finally {
      setPending(null);
    }
  }, []);

  const clear = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  return { pending, error, notice, run, clear, setError, setNotice };
}

type Run = ReturnType<typeof useRunAction>['run'];

export function imageUploader(run: Run, url: string) {
  return async (file: File): Promise<string | null> => {
    const res = await run('upload-image', url, { data: { file } });
    const result = res?.result as { kind?: string; url?: string } | undefined;
    return result?.kind === 'image' && result.url ? result.url : null;
  };
}

export interface ActionFeedbackProps {
  error: string | null;
  notice: string | null;
  onDismiss?: () => void;
  errorTitle?: string;
}

export function ActionFeedback({ error, notice, onDismiss, errorTitle = '操作を完了できませんでした' }: ActionFeedbackProps) {
  if (error) {
    return (
      <Notification type="error" title={errorTitle} onDismiss={onDismiss}>
        <p>{error}</p>
      </Notification>
    );
  }
  if (notice) return <Notification type="success" title={notice} onDismiss={onDismiss} />;
  return null;
}
