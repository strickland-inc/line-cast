import type { ReactNode } from 'react';

export interface AccountScopeProps {
  account: { name: string } | null;
  note?: ReactNode;
  allAccounts?: boolean;
}

export function AccountScope({ account, note, allAccounts }: AccountScopeProps) {
  const scope = allAccounts ? (
    <>すべての LINE アカウントを表示しています。</>
  ) : account ? null : (
    <>LINE アカウントが選ばれていません。サイドバーで選んでください。</>
  );
  if (!scope && !note) return null;
  return (
    <p className="lc-account-scope">
      {scope}
      {scope && note && ' '}
      {note}
    </p>
  );
}
