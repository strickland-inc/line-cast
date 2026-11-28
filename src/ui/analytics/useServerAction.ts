// ページの action を呼ぶ小さな hook。Void の `action()` を包み、実行中・失敗の文・欄ごとの誤りを持つ。
// 成功すると Void がページの loader を動かし直すので、画面は新しい props で描き直される。
//
//   const save = useServerAction();
//   await save.run('/admin/conversions?create', { name, eventType });
//   save.fieldErrors.name  // 欄の近くに出す
//   save.error             // 上部の Notification に出す
import { action, getValidationErrors, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';

type ActionUrl = Parameters<typeof action>[0];
type ActionMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ServerAction {
  /** 成功で true。失敗の文は `error`、欄の誤りは `fieldErrors` に入る */
  run: (url: string, data?: Record<string, unknown>, method?: ActionMethod) => Promise<boolean>;
  pending: boolean;
  error: string | null;
  fieldErrors: Record<string, string>;
  reset: () => void;
}

const FALLBACK = '操作を完了できませんでした。しばらくしてから、もう一度お試しください。';
const FORBIDDEN = 'この操作を行う権限がありません。';

/** 失敗を画面の文にする。403 は権限、それ以外の 5xx や通信の失敗は決まった文（例外の文を出さない） */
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
