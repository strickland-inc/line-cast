// 画面がすべてのアカウントを見ているときと、アカウントが選ばれていないときに、見出しの下に文で示す。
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
  // 選択中のアカウント名はサイドバーのアカウント切替に出ているので、ここでは繰り返さない。
  // 全アカウントを見る画面と、アカウントが選ばれていないときだけ文で示す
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
