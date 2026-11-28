// 画面の「読み込み中」と「失敗」。
// - 読み込み中: 最初の表示はサーバーで描くので、絞り込みや再読み込みで loader が動いている間だけ出す
// - 失敗: loader が loadSafely で失敗を返したとき。再読み込みのボタンで loader をもう一度動かす
import { useNavigation, useRouter } from '@void/react';
import { Button } from '../Button';
import { ErrorState, LoadingState } from '../feedback';

/** このページの loader が動いている間だけ「読み込み中」を出す */
export function NavigationBusy({ label = '読み込み中' }: { label?: string }) {
  const navigation = useNavigation();
  const router = useRouter();
  const pendingPath = navigation.location ? navigation.location.pathname : null;
  const busy = navigation.state === 'loading' && pendingPath === router.path;
  if (!busy) return null;
  return <LoadingState label={label} className="lc-an-busy" />;
}

export interface LoadFailureProps {
  /** 何が読めなかったか（「CVポイントを読み込めませんでした」） */
  title: string;
  description?: string;
  headingLevel?: 2 | 3 | 4;
}

export function LoadFailure({
  title,
  description = 'しばらくしてから、もう一度お試しください。続くときは管理者に連絡してください。',
  headingLevel = 2,
}: LoadFailureProps) {
  const router = useRouter();
  return (
    <ErrorState
      title={title}
      description={description}
      headingLevel={headingLevel}
      action={
        <Button variant="secondary" icon="refresh" onClick={() => void router.refresh()}>
          再読み込み
        </Button>
      }
    />
  );
}
