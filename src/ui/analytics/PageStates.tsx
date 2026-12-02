import { useNavigation, useRouter } from '@void/react';
import { Button } from '../Button';
import { ErrorState, LoadingState } from '../feedback';

export function NavigationBusy({ label = '読み込み中' }: { label?: string }) {
  const navigation = useNavigation();
  const router = useRouter();
  const pendingPath = navigation.location ? navigation.location.pathname : null;
  const busy = navigation.state === 'loading' && pendingPath === router.path;
  if (!busy) return null;
  return <LoadingState label={label} className="lc-an-busy" />;
}

export interface LoadFailureProps {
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
