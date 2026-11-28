// メインの画面のボタンから page の action を呼ぶ hook。Void の `action()` を包み、実行中・失敗の文・欄の誤りを持つ。
// 成功すると Void が loader を動かし直すので、画面は新しい props で描き直される。
//
//   const save = useCrmAction('タグの追加に失敗しました');
//   await save.run('/admin/friends?addTag', { friendId, tagId });
import { action, getValidationErrors, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';

type ActionUrl = Parameters<typeof action>[0];

export interface CrmAction {
  run: (url: string, data?: Record<string, unknown>) => Promise<boolean>;
  pending: boolean;
  /** 画面の上に出す文（失敗したときだけ） */
  error: string | null;
  /** 欄ごとの誤り（ValidationError） */
  fieldErrors: Record<string, string>;
  reset: () => void;
}

/** 失敗の文。4xx は action が決めた文、403 は権限の文、それ以外は `fallback`（例外の中身は出さない） */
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
