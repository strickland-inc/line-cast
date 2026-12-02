import { EmptyState } from '../feedback';

export function NoAccountState({ what }: { what?: string }) {
  return (
    <EmptyState
      icon="info"
      title="アカウントを選択してください"
      description={`サイドバーの「LINE アカウント」で、${what ? `${what}を見る` : '操作する'}アカウントを選んでください。`}
    />
  );
}
