import { useRouter } from '@void/react';
import { useRef, useState } from 'react';
import type { FollowerImportState } from '../../../server/accounts/follower-import';
import { Button } from '../../Button';
import { Notification } from '../../feedback';
import { callAccountsAction } from './useAccountsAction';

type State = Omit<FollowerImportState, 'lockToken' | 'lockUntil'>;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** 止めずに回す上限。1段で LINE の 1ページ（最大1,000人）を読むので、200段で20万人まで */
const MAX_STEPS = 200;

function progressText(state: State): string {
  if (state.phase === 'completed') {
    const applied = state.imported + state.reactivated + state.claimedUnassigned;
    const held = state.conflicts + state.invalid;
    return `完了: ${state.received}件確認、${applied}件反映、${held}件保留`;
  }
  if (state.phase === 'not_started') return 'まだ移行していません。';
  return `友だちID ${state.received}件を確認済み・プロフィール ${state.profilesProcessed}件を処理済み`;
}

/**
 * 既存友だちのワンタイム移行。LINE の followers/ids で友だちを取り込み、プロフィールを埋める。
 * 進めるのは画面（cron では進まない）。completed になるまで step の action を繰り返し呼び、busy なら1秒待つ。
 * 進み具合は live region で読み上げる。
 */
export function FollowerImport({ accountId, accountName, initial }: { accountId: string; accountName: string; initial: State }) {
  const router = useRouter();
  const [state, setState] = useState<State>(initial);
  const [running, setRunning] = useState<'detect' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef(false);

  const take = (result: unknown): { state?: State; busy?: boolean } => (result ?? {}) as { state?: State; busy?: boolean };

  const detect = async () => {
    setRunning('detect');
    setError(null);
    const outcome = await callAccountsAction('importDetect', { accountId });
    if (!outcome.ok) setError(outcome.error ?? '利用可否を確認できませんでした');
    const next = take(outcome.result).state;
    if (next) setState(next);
    setRunning(null);
  };

  const runImport = async () => {
    setRunning('import');
    setError(null);
    stopRef.current = false;
    const started = await callAccountsAction('importStart', { accountId });
    if (!started.ok) {
      setError(started.error ?? '移行を開始できませんでした');
      setRunning(null);
      return;
    }
    let current = take(started.result).state ?? state;
    setState(current);
    for (let i = 0; i < MAX_STEPS && current.phase !== 'completed' && !stopRef.current; i++) {
      const step = await callAccountsAction('importStep', { accountId });
      if (!step.ok) {
        setError(step.error ?? '移行を進められませんでした');
        break;
      }
      const { state: next, busy } = take(step.result);
      if (next) {
        current = next;
        setState(next);
      }
      if (current.lastError) {
        setError(`移行が途中で止まりました（${current.lastError}）。「移行を再開」で続きから進めます。`);
        break;
      }
      if (busy) await wait(1000);
    }
    setRunning(null);
    router.refresh();
  };

  return (
    <div className="lc-account-card__section">
      <h3 className="lc-account-card__heading">
        既存友だちのワンタイム移行
      </h3>
      <p className="lc-text-muted">
        このアカウントを友だち追加済みの人を、LINE から一度だけ取り込みます。LINE の認証済みアカウントだけが使えます。
      </p>
      <p role="status" aria-live="polite" className="lc-account-import__progress">
        {state.capability === 'available' ? progressText(state) : ''}
      </p>
      {state.capability === 'unknown' && <p>利用できるかをまだ確かめていません。</p>}
      {state.capability === 'unavailable' && (
        <p>
          このアカウントでは使えません（LINE の認証済みアカウントではありません）。LINE で認証を受けたあと、もう一度確かめてください。
        </p>
      )}
      {error && (
        <Notification type="error" title="移行を完了できませんでした" headingLevel={4} onDismiss={() => setError(null)}>
          <p>{error}</p>
        </Notification>
      )}
      <div className="lc-cluster lc-cluster--sm">
          {state.capability !== 'available' && (
            <Button variant="secondary" size="sm" loading={running === 'detect'} disabled={running === 'import'} onClick={detect}>
              {state.capability === 'unavailable' ? '認証後に利用可否を再確認' : '利用可否を確認'}
            </Button>
          )}
          {state.capability === 'available' && state.phase !== 'completed' && (
            <Button
              variant="secondary"
              size="sm"
              loading={running === 'import'}
              loadingText="移行中"
              onClick={runImport}
              aria-label={`${accountName}の既存友だちを${state.phase === 'not_started' ? '移行' : '再開'}`}
            >
              {state.phase === 'not_started' ? '一度だけ移行を開始' : '移行を再開'}
            </Button>
          )}
          {running === 'import' && (
            <Button variant="tertiary" size="sm" onClick={() => (stopRef.current = true)}>
              一時停止
            </Button>
          )}
      </div>
    </div>
  );
}
