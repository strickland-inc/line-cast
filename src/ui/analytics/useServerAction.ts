import { action, getValidationErrors, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';

type ActionUrl = Parameters<typeof action>[0];
type ActionMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ServerAction {
  run: (url: string, data?: Record<string, unknown>, method?: ActionMethod) => Promise<boolean>;
  pending: boolean;
  error: string | null;
  fieldErrors: Record<string, string>;
  reset: () => void;
}

const FALLBACK = '操作を完了できませんでした。しばらくしてから、もう一度お試しください。';
const FORBIDDEN = 'この操作を行う権限がありません。';

export function describeActionError(error: unknown): string {
  if (isVoidActionError(error)) {
    if (error.status === 403) return FORBIDDEN;
    if (error.status >= 400 && error.status < 500 && error.message && !/^Action failed/.test(error.message)) {
      return error.message;
    }
  }
  return FALLBACK;
}

export function useServerAction(): ServerAction {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const reset = useCallback(() => {
    setError(null);
    setFieldErrors({});
  }, []);

  const run = useCallback(async (url: string, data?: Record<string, unknown>, method: ActionMethod = 'POST') => {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await action(url as ActionUrl, { data, method, preserveScroll: true } as never);
      if (result.ok) return true;
      const fields = getValidationErrors((result.error as { body?: unknown }).body);
      if (fields && Object.keys(fields).length > 0) {
        setFieldErrors(fields);
        setError('入力に誤りがあります。各欄の説明を確かめてください。');
      } else {
        setError(describeActionError(result.error));
      }
      return false;
    } catch (thrown) {
      setError(describeActionError(thrown));
      return false;
    } finally {
      setPending(false);
    }
  }, []);

  return { run, pending, error, fieldErrors, reset };
}
