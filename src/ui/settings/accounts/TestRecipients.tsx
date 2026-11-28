import { useEffect, useId, useRef, useState } from 'react';
import type { TestRecipient } from '../../../server/accounts/settings';
import { Button } from '../../Button';
import { Notification } from '../../feedback';
import { callAccountsAction } from './useAccountsAction';

function nameOf(r: TestRecipient): string {
  return r.displayName || '名前未取得';
}

/**
 * テスト送信先。2文字以上で300ミリ秒待って、そのアカウントの友だちを10人まで探す。
 * 選ぶか外すたびに保存する。失敗は文で出す。
 */
export function TestRecipients({ accountId, initial }: { accountId: string; initial: TestRecipient[] }) {
  const baseId = `tr${useId()}`;
  const [recipients, setRecipients] = useState<TestRecipient[]>(initial);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<TestRecipient[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setCandidates(null);
      return;
    }
    const mine = ++seq.current;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const outcome = await callAccountsAction('searchRecipients', { accountId, q });
      if (mine !== seq.current) return;
      setSearching(false);
      if (!outcome.ok) {
        setError(outcome.error ?? '友だちを探せませんでした');
        return;
      }
      const items = ((outcome.result as { items?: TestRecipient[] } | undefined)?.items ?? []).filter(
        (c) => !recipients.some((r) => r.id === c.id),
      );
      setCandidates(items);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, accountId, recipients]);

  const save = async (next: TestRecipient[], message: string) => {
    setError(null);
    const outcome = await callAccountsAction('saveRecipients', { accountId, friendIds: next.map((r) => r.id) });
    if (!outcome.ok) {
      setError(outcome.error ?? 'テスト送信先を保存できませんでした');
      return;
    }
    setRecipients(next);
    setStatus(message);
  };

  return (
    <div className="lc-account-card__section">
      <h3 className="lc-account-card__heading">
        テスト送信先
      </h3>
      <p className="lc-text-muted">配信の「テスト送信」で、ここに入れた友だちに送ります。</p>
      {recipients.length === 0 ? (
        <p>まだ登録していません。</p>
      ) : (
        <ul className="lc-account-recipients" aria-label="登録済みのテスト送信先">
          {recipients.map((r) => (
            <li key={r.id} className="lc-account-recipients__item">
              <span>{nameOf(r)}</span>
              <Button
                  variant="tertiary"
                  size="sm"
                  icon="close"
                  aria-label={`${nameOf(r)}をテスト送信先から外す`}
                  onClick={() => save(recipients.filter((x) => x.id !== r.id), `${nameOf(r)}を外しました`)}
                >
                  外す
                </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="lc-field">
          <label className="lc-field__label" htmlFor={`${baseId}-q`}>
            友だちを探して追加
          </label>
          <p className="lc-field__hint" id={`${baseId}-hint`}>
            表示名か LINE の userId を2文字以上入れると、候補が出ます。
          </p>
          <input
            id={`${baseId}-q`}
            className="lc-input lc-input--md"
            type="search"
            value={query}
            aria-describedby={`${baseId}-hint`}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      <p role="status" aria-live="polite" className="lc-account-import__progress">
        {searching ? '探しています' : candidates ? `候補 ${candidates.length}件` : status}
      </p>
      {candidates && candidates.length > 0 && (
        <ul className="lc-account-recipients" aria-label="候補">
          {candidates.map((c) => (
            <li key={c.id} className="lc-account-recipients__item">
              <span>{nameOf(c)}</span>
              <Button
                variant="secondary"
                size="sm"
                icon="plus"
                aria-label={`${nameOf(c)}をテスト送信先に追加`}
                onClick={async () => {
                  await save([...recipients, c], `${nameOf(c)}を追加しました`);
                  setQuery('');
                }}
              >
                追加
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <Notification type="error" title="テスト送信先を変えられませんでした" headingLevel={4} onDismiss={() => setError(null)}>
          <p>{error}</p>
        </Notification>
      )}
    </div>
  );
}
