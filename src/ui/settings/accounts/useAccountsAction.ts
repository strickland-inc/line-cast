// /admin/accounts の action を、フォームを使わずに呼ぶ。押したボタン（key）の処理中と、結果の文を持つ。
// action が shared の accountsResult に置いた値（候補の一覧、移行の状態）を返す。
import { action } from '@void/react';
import { useCallback, useState } from 'react';
import { actionErrorText, type PageNotice } from '../../booking';

/** pages/admin/accounts/index.server.ts の ACCOUNTS_RESULT_KEY と同じ */
const RESULT_KEY = 'accountsResult';

export type AccountsActionName =
  | 'update'
  | 'setActive'
  | 'settings'
  | 'delete'
  | 'order'
  | 'linkBaseUrl'
  | 'trackedLinkBaseUrl'
  | 'searchRecipients'
  | 'saveRecipients'
  | 'importDetect'
  | 'importStart'
  | 'importStep';

export interface AccountsActionOutcome {
  ok: boolean;
  /** action が置いた結果。無ければ undefined */
  result?: unknown;
  /** 失敗の文 */
  error?: string;
}

/** 1回呼ぶ。例外は投げず、失敗は文にして返す */
export async function callAccountsAction(name: AccountsActionName, data: Record<string, unknown>): Promise<AccountsActionOutcome> {
  try {
    const res = await (action as (url: string, options: unknown) => ReturnType<typeof action>)(`/admin/accounts?${name}`, {
      data,
      method: 'POST',
    });
    if (!res.ok) return { ok: false, error: actionErrorText(res.error) };
    const shared = (res.pageData as { shared?: Record<string, unknown> } | undefined)?.shared;
    return { ok: true, result: shared?.[RESULT_KEY] };
  } catch (error) {
    return { ok: false, error: actionErrorText(error) };
  }
}

/** ボタンから呼ぶ。pending は押したボタンの key、notice は完了か失敗の文 */
export function useAccountsAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);

  const run = useCallback(
    async (key: string, name: AccountsActionName, data: Record<string, unknown>, success?: string): Promise<AccountsActionOutcome> => {
      setPending(key);
      setNotice(null);
      const outcome = await callAccountsAction(name, data);
      setPending(null);
      if (!outcome.ok) setNotice({ type: 'error', text: outcome.error ?? '操作を完了できませんでした' });
      else if (success) setNotice({ type: 'success', text: success });
      return outcome;
    },
    [],
  );

  return { run, pending, notice, setNotice, clearNotice: () => setNotice(null) };
}
