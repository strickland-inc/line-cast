// /admin/webhooks の action を呼ぶ。実行中の印と、失敗の文、欄ごとの誤りを持つ。
// 作成とシークレットの設定では、action が shared に置いたシークレット（一度だけ返る）も受け取る。
import { action, getValidationErrors, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';
import { describeActionError } from '../analytics/useServerAction';

/** src/server/platform/admin-views.ts の SETTINGS_RESULT_KEY と同じ */
const RESULT_KEY = 'settingsResult';

export interface IssuedSecret {
  kind: 'webhookSecret';
  webhookKind: 'incoming' | 'outgoing';
  name: string;
  secret: string;
  receiveUrl: string | null;
}

export interface WebhookRunResult {
  ok: boolean;
  issued: IssuedSecret | null;
}

export function useWebhookAction() {
  /** いま動いている操作の印（行ごとのボタンの実行中表示に使う）。無ければ null */
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const reset = useCallback(() => {
    setError(null);
    setFieldErrors({});
  }, []);

  const run = useCallback(async (key: string, name: string, data: Record<string, unknown>): Promise<WebhookRunResult> => {
    setPending(key);
    setError(null);
    setFieldErrors({});
    try {
      const result = await action(`/admin/webhooks?${name}` as never, { data, preserveScroll: true } as never);
      if (result.ok) {
        const shared = (result.pageData as { shared?: Record<string, unknown> } | undefined)?.shared;
        const value = shared?.[RESULT_KEY] as IssuedSecret | undefined;
        return { ok: true, issued: value?.kind === 'webhookSecret' ? value : null };
      }
      const fields = getValidationErrors((result.error as { body?: unknown }).body);
      if (fields && Object.keys(fields).length > 0) {
        setFieldErrors(fields);
        setError('入力に誤りがあります。各欄の説明を確かめてください。');
      } else {
        setError(describeActionError(result.error));
      }
      return { ok: false, issued: null };
    } catch (thrown) {
      setError(isVoidActionError(thrown) || thrown instanceof Error ? describeActionError(thrown) : '操作を完了できませんでした。');
      return { ok: false, issued: null };
    } finally {
      setPending(null);
    }
  }, []);

  return { run, pending, error, fieldErrors, reset, setError };
}
