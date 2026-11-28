// 画面がどのアカウントで絞っているかを、見出しの下に文で示す。
// アカウントは loader が pageContext() で返す `account` を渡す。
import type { ReactNode } from 'react';

export interface AccountScopeProps {
  /** 選択中のアカウント（pageContext の account）。null は未選択 */
  account: { name: string } | null;
  /** 絞り込みの補足（例「全アカウント共通のシナリオも表示します」） */
  note?: ReactNode;
  /** すべてのアカウントを見る画面（アカウントで絞らない） */
  allAccounts?: boolean;
}

export function AccountScope({ account, note, allAccounts }: AccountScopeProps) {
  return (
    <p className="lc-account-scope">
      {allAccounts ? (
        <>すべての LINE アカウントを表示しています。</>
      ) : account ? (
        <>
          表示中のアカウント：<strong>{account.name}</strong>
        </>
      ) : (
        <>LINE アカウントが選ばれていません。サイドバーで選んでください。</>
      )}
      {note && <> {note}</>}
    </p>
  );
}
