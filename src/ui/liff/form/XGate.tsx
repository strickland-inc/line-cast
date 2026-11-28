// X のエンゲージメントゲート。
// ブラウザから X Harness を直接呼ぶ。入力した X のユーザー名がその origin へ送られる。
//   GET {base}/api/engagement-gates/:gateId/repliers          フォームを開いたときの先読み。候補の一覧
//   GET {base}/api/engagement-gates/:gateId/verify?username=  入力欄を離れたとき（候補を選んだときはすぐ）
import { useEffect, useId, useRef, useState } from 'react';
import { FormField, Icon, LoadingState, Notification } from '../../index';
import { normalizeXUsername } from './logic';

export interface Replier {
  username: string;
  displayName: string;
  profileImageUrl: string | null;
}

export interface GateTarget {
  /** X Harness の origin。無ければ先読みも確認もしない */
  base: string | null;
  gateId: string | null;
}

interface VerifyCondition {
  type: string;
  label: string;
  required: boolean;
  passed: boolean;
}

interface VerifyResult {
  eligible: boolean;
  userNotFound?: boolean;
  conditions?: VerifyCondition[];
}

type VerifyState = { kind: 'none' } | { kind: 'checking' } | { kind: 'result'; result: VerifyResult } | { kind: 'error' };
type HintKind = 'short' | 'no-reaction' | 'not-listed' | null;

const CONDITION_LABELS: Array<[string, string]> = [
  ['reply', 'リプライ'],
  ['like', 'いいね'],
  ['repost', 'リポスト'],
  ['follow', 'フォロー'],
];

const SUGGEST_LIMIT = 5;
const MIN_QUERY = 3;
/** 候補を選ぶ前に入力欄の blur が走るので、その分だけ待ってから候補を閉じる */
const BLUR_CLOSE_MS = 150;
const BLUR_VERIFY_MS = 300;

function gateUrl(target: GateTarget, tail: string): string | null {
  return target.base && target.gateId ? `${target.base}/api/engagement-gates/${encodeURIComponent(target.gateId)}/${tail}` : null;
}

/** 候補の先読み。失敗しても止めず、空の一覧で「読み込み済み」にする */
export function useReplierPool(target: GateTarget): { pool: Replier[]; ready: boolean } {
  const [state, setState] = useState<{ pool: Replier[]; ready: boolean }>({ pool: [], ready: false });
  const { base, gateId } = target;
  useEffect(() => {
    const url = gateUrl({ base, gateId }, 'repliers');
    if (!url) {
      setState({ pool: [], ready: true });
      return;
    }
    let active = true;
    fetch(url)
      .then((res) => res.json() as Promise<{ success?: boolean; data?: Replier[] }>)
      .then((json) => active && setState({ pool: Array.isArray(json.data) ? json.data : [], ready: true }))
      .catch(() => active && setState({ pool: [], ready: true }));
    return () => {
      active = false;
    };
  }, [base, gateId]);
  return state;
}

export interface XUsernameFieldProps {
  label: string;
  required?: boolean;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  target: GateTarget;
  pool: Replier[];
  poolReady: boolean;
  /** 2 ページ目で、候補の先読みが終わるまで入力を止める */
  waitForPool: boolean;
  /** 確認が通ったユーザー名。入力を変えると空に戻る */
  verified: string;
  onVerified: (username: string) => void;
}

export function XUsernameField(props: XUsernameFieldProps) {
  const { label, required, placeholder, value, onChange, error, target, pool, poolReady, waitForPool, verified, onVerified } = props;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [suggestions, setSuggestions] = useState<Replier[]>([]);
  const [focused, setFocused] = useState(-1);
  const [hint, setHint] = useState<HintKind>(null);
  const [verify, setVerify] = useState<VerifyState>({ kind: 'none' });
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const verifyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 入力が変わったあとに返った古い確認の結果を捨てる
  const sequence = useRef(0);
  const loading = waitForPool && !poolReady;

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (verifyTimer.current) clearTimeout(verifyTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (waitForPool && poolReady) inputRef.current?.focus();
  }, [waitForPool, poolReady]);

  const closeSuggestions = () => {
    setSuggestions([]);
    setFocused(-1);
    setHint(null);
  };

  const triggerVerify = async (username: string) => {
    const clean = normalizeXUsername(username);
    const url = clean ? gateUrl(target, `verify?username=${encodeURIComponent(clean)}`) : null;
    if (!url) return;
    const mine = ++sequence.current;
    setVerify({ kind: 'checking' });
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('verify failed');
      const json = (await res.json()) as { success?: boolean; data?: VerifyResult };
      if (mine !== sequence.current) return;
      if (!json.data) throw new Error('verify failed');
      setVerify({ kind: 'result', result: json.data });
      // 見つかったユーザーは送信を許す（最後の資格の判定はサーバーが行う）
      if (!json.data.userNotFound) {
        onVerified(clean);
        onChange(clean);
      }
    } catch {
      if (mine === sequence.current) setVerify({ kind: 'error' });
    }
  };

  const select = (username: string) => {
    onChange(username);
    onVerified(username);
    closeSuggestions();
    inputRef.current?.focus();
    void triggerVerify(username);
  };

  const handleInput = (raw: string) => {
    onChange(raw);
    const q = normalizeXUsername(raw);
    if (verifyTimer.current) clearTimeout(verifyTimer.current);
    sequence.current += 1;
    if (q !== verified) onVerified('');
    if (!q) {
      closeSuggestions();
      setVerify({ kind: 'none' });
      return;
    }
    if (q.length < MIN_QUERY) {
      setSuggestions([]);
      setFocused(-1);
      setHint('short');
      setVerify({ kind: 'none' });
      return;
    }
    const lower = q.toLowerCase();
    const matches = pool
      .filter((r) => r.username.toLowerCase().includes(lower) || r.displayName.toLowerCase().includes(lower))
      .slice(0, SUGGEST_LIMIT);
    setSuggestions(matches);
    setFocused(-1);
    setHint(matches.length === 0 ? (pool.length === 0 ? 'no-reaction' : 'not-listed') : null);
  };

  const handleKeyDown = (key: string, preventDefault: () => void) => {
    if (suggestions.length === 0) return;
    if (key === 'ArrowDown') {
      preventDefault();
      setFocused((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (key === 'ArrowUp') {
      preventDefault();
      setFocused((i) => Math.max(i - 1, 0));
    } else if (key === 'Enter' && focused >= 0) {
      preventDefault();
      const picked = suggestions[focused];
      if (picked) select(picked.username);
    } else if (key === 'Escape') {
      closeSuggestions();
    }
  };

  const handleBlur = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      closeSuggestions();
      const username = normalizeXUsername(inputRef.current?.value ?? '');
      if (username && target.gateId) {
        if (verifyTimer.current) clearTimeout(verifyTimer.current);
        verifyTimer.current = setTimeout(() => void triggerVerify(username), BLUR_VERIFY_MS);
      }
    }, BLUR_CLOSE_MS);
  };

  const open = suggestions.length > 0;
  const hintId = `${listId}-hint`;

  return (
    <div className="lc-xgate">
      {loading && <LoadingState label="X 連携データを読み込み中" />}
      <FormField
        label={label}
        required={required}
        error={error}
        hint="X の ID か名前で検索します（3 文字以上）。入力したら、入力欄の外をタップして確認します。"
      >
        {(control) => (
          <div className="lc-xgate__wrap">
            <input
              ref={inputRef}
              {...control}
              aria-describedby={[control['aria-describedby'], hint ? hintId : undefined].filter(Boolean).join(' ') || undefined}
              className="lc-input lc-input--md"
              type="text"
              name="x_username"
              value={value}
              placeholder={placeholder}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={loading}
              role="combobox"
              aria-expanded={open}
              aria-controls={`${listId}-list`}
              aria-autocomplete="list"
              aria-activedescendant={open && focused >= 0 ? `${listId}-opt-${focused}` : undefined}
              onChange={(e) => handleInput(e.target.value)}
              onKeyDown={(e) => handleKeyDown(e.key, () => e.preventDefault())}
              onBlur={handleBlur}
            />
            <ul id={`${listId}-list`} className="lc-xgate__list" role="listbox" aria-label="候補" hidden={!open}>
              {suggestions.map((s, i) => (
                <li
                  key={s.username}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === focused}
                  className="lc-xgate__option"
                  // blur で候補が閉じる前に選ぶため、mousedown で受ける
                  onMouseDown={(e) => {
                    e.preventDefault();
                    select(s.username);
                  }}
                >
                  {s.profileImageUrl ? (
                    <img className="lc-xgate__avatar" src={s.profileImageUrl} alt="" width={32} height={32} />
                  ) : (
                    <span className="lc-xgate__avatar lc-xgate__avatar--blank" aria-hidden="true">
                      @
                    </span>
                  )}
                  <span className="lc-xgate__names">
                    <span className="lc-xgate__display">{s.displayName}</span>
                    <span className="lc-xgate__username">@{s.username}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </FormField>
      {hint && (
        <p className="lc-xgate__hint" id={hintId} role="status">
          {hint === 'short' && '3 文字以上入力してください'}
          {hint === 'no-reaction' && 'まだリアクションがありません。ポストにリポストとフォローをしてから、もう一度お試しください。'}
          {hint === 'not-listed' && '候補に表示されなくても、そのまま ID を入力して送信できます。'}
        </p>
      )}
      <VerifyView state={verify} />
    </div>
  );
}

function VerifyView({ state }: { state: VerifyState }) {
  if (state.kind === 'none') return null;
  if (state.kind === 'checking') return <LoadingState label="条件を確認中" />;
  if (state.kind === 'error') {
    return (
      <Notification type="error" headingLevel={3} title="確認中にエラーが発生しました">
        しばらく待ってから、もう一度お試しください。
      </Notification>
    );
  }
  const { result } = state;
  if (result.userNotFound) {
    return (
      <Notification type="error" headingLevel={3} title="X アカウントが見つかりません">
        ID を確認して、もう一度お試しください。
      </Notification>
    );
  }
  const byType = new Map((result.conditions ?? []).map((c) => [c.type, c]));
  const rows = CONDITION_LABELS.flatMap(([type, label]) => {
    const condition = byType.get(type);
    return condition ? [{ type, label, condition }] : [];
  });
  return (
    <div className="lc-xgate__result">
      {rows.length > 0 && (
        <ul className="lc-xgate__conditions" aria-label="条件の確認結果">
          {rows.map(({ type, label, condition }) => {
            const status = !condition.required ? 'na' : condition.passed ? 'pass' : 'fail';
            return (
              <li key={type} className="lc-xgate__condition">
                <Icon name={status === 'pass' ? 'check' : status === 'fail' ? 'close' : 'dot'} size={24} className={`lc-xgate__mark lc-xgate__mark--${status}`} />
                <span className="lc-xgate__condition-label">{label}</span>
                <span className="lc-xgate__condition-status">{status === 'pass' ? '達成' : status === 'fail' ? '未達成' : '対象外'}</span>
              </li>
            );
          })}
        </ul>
      )}
      {result.eligible ? (
        <Notification type="success" headingLevel={3} title="条件を達成しています">
          特典を受け取れます。
        </Notification>
      ) : (
        <Notification type="warning" headingLevel={3} title="条件を満たしていません">
          ポストにいいね、リプライ、リポストをしてから、もう一度お試しください。
        </Notification>
      )}
    </div>
  );
}
