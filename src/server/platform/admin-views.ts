// 設定の画面（pages/admin/staff・pools・users・health・emergency）の loader と action が使う道具。
// - ApiError（英語の文のこともある）を、画面に出せる日本語の文に直して投げ直す
// - action の結果（発行した API キー、緊急停止の結果など）を shared に置き、画面へ返す
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { failAction } from '../booking/admin-views';

/** action の結果を置く shared のキー。画面は `action()` の `pageData.shared[SETTINGS_RESULT_KEY]` で読む */
export const SETTINGS_RESULT_KEY = 'settingsResult';

/** action の結果を shared に置く（loader の再実行のあと、そのまま画面に届く） */
export function setSettingsResult(c: Context, value: unknown): void {
  const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
  c.set('shared' as never, { ...shared, [SETTINGS_RESULT_KEY]: value } as never);
}

/**
 * 処理を呼び、ApiError（HTTPException）を日本語の文にして投げ直す。
 * messages は ApiError の文 → 画面の文。無ければ、日本語の文はそのまま、英語なら fallback。
 */
export async function runSettingsAction<T>(fn: () => Promise<T>, messages: Record<string, string>, fallback: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HTTPException && !error.res) {
      const mapped = messages[error.message] ?? (/[ぁ-んァ-ヶ一-龠]/.test(error.message) ? error.message : fallback);
      failAction(error.status, mapped);
    }
    throw error;
  }
}
