import { EmptyState } from '../feedback';

/** The page filters by the account chosen in the sidebar, and none is chosen. */
export function NoAccountState({ what }: { what?: string }) {
  return (
    <EmptyState
      icon="info"
      title="アカウントを選択してください"
      description={`サイドバーの「LINE アカウント」で、${what ? `${what}を見る` : '操作する'}アカウントを選んでください。`}
    />
  );
}
