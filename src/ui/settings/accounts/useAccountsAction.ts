import { action } from '@void/react';
import { useCallback, useState } from 'react';
import { actionErrorText, type PageNotice } from '../../booking';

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
  result?: unknown;
  error?: string;
}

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
