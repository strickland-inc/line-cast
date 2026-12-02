import { action, getValidationErrors, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';

type ActionUrl = Parameters<typeof action>[0];

export interface CrmAction {
  run: (url: string, data?: Record<string, unknown>) => Promise<boolean>;
  pending: boolean;
  error: string | null;
  fieldErrors: Record<string, string>;
  reset: () => void;
}

export function describeCrmError(error: unknown, fallback: string): string {
  if (isVoidActionError(error)) {
    if (error.status === 403) return 'この操作を行う権限がありません。';
    if (error.status >= 400 && error.status < 500 && error.message && !/^Action failed/.test(error.message)) return error.message;
  }
  return fallback;
}

export function useCrmAction(fallback: string): CrmAction {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const reset = useCallback(() => {
    setError(null);
    setFieldErrors({});
  }, []);

  const run = useCallback(
    async (url: string, data?: Record<string, unknown>) => {
      setPending(true);
      setError(null);
      setFieldErrors({});
      try {
        const result = await action(url as ActionUrl, { data, preserveScroll: true } as never);
        if (result.ok) return true;
        const fields = getValidationErrors((result.error as { body?: unknown }).body);
        if (fields && Object.keys(fields).length > 0) {
          setFieldErrors(fields as Record<string, string>);
          setError(Object.values(fields)[0] as string);
        } else {
          setError(describeCrmError(result.error, fallback));
        }
        return false;
      } catch (err) {
        setError(describeCrmError(err, fallback));
        return false;
      } finally {
        setPending(false);
      }
    },
    [fallback],
  );

  return { run, pending, error, fieldErrors, reset };
}
