// ページの action を呼ぶ小さな道具。押したボタンの処理中、誤りの文、完了の文を持つ。
// 呼び先は `/admin/<画面>?<action 名>`（Void の named actions）。成功すると Void が loader を呼び直し、画面が新しい値になる。
import { action, isVoidActionError } from '@void/react';
import { useCallback, useState } from 'react';
import { Notification } from '../feedback';

/** src/server/delivery-admin/page.ts の DELIVERY_RESULT_KEY と同じ */
export const DELIVERY_RESULT_KEY = 'deliveryResult';

export interface RunOptions {
  data?: Record<string, unknown>;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** 成功したときに出す文 */
  success?: string;
}

export interface RunResult {
  /** action が setActionResult() で置いた値 */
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

  /**
   * `key` は押したボタンの名前（処理中の表示に使う）。成功なら RunResult、失敗なら null を返し、文は error に入る。
   */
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

/**
 * MessageEditor の onUploadImage に渡す関数。`url` は uploadImageFromAction() を呼ぶ action
 * （例 `/admin/broadcasts?uploadImage`）。成功なら画像の公開 URL を返す。
 */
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
  /** 誤りの見出し。既定は「操作を完了できませんでした」 */
  errorTitle?: string;
}

/** 操作の結果の通知。誤りは role="alert"、完了は role="status" で読み上げる */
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
