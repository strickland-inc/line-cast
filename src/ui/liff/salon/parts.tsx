// 各ステップで共通の部品（見出し、戻るボタン、読み込みの状態、アバター）。
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, ErrorState, LoadingState } from "../../index";

export type Load<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "error"; error: unknown };

/** 取得して、読み込み中・成功・失敗の3つを返す。`reload` で同じ取得をやり直す */
export function useLoad<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[],
): [Load<T>, () => void] {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Load<T>>({ kind: "loading" });
  useEffect(() => {
    let active = true;
    setState({ kind: "loading" });
    fetcher().then(
      (data) => active && setState({ kind: "ready", data }),
      (error: unknown) => active && setState({ kind: "error", error }),
    );
    return () => {
      active = false;
    };
    // fetcher は毎回作り直されるので deps に入れない。取り直す条件は呼び出し側の deps と attempt
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, ...deps]);
  return [state, () => setAttempt((n) => n + 1)];
}

export interface StepHeaderProps {
  title: string;
  /** `ステップ N / 4` の N。履歴など、ステップでない画面では渡さない */
  step?: number;
  lead?: ReactNode;
}

export const STEP_COUNT = 4;

/** 画面が切り替わったあとか。最初の画面では見出しにフォーカスを移さない（開いた直後に枠が出ないように） */
export const NavigatedContext = createContext(false);

/** 画面ごとの h1。ステップが変わったことが読み上げでも分かるよう、出たときにフォーカスを移す */
export function StepHeader({ title, step, lead }: StepHeaderProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  const navigated = useContext(NavigatedContext);
  useEffect(() => {
    if (!navigated) return;
    ref.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
    // 切り替わった瞬間の 1 回だけ。同じ画面の再描画では動かさない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <header className="lc-liff-header">
      <h1 ref={ref} tabIndex={-1} className="lc-salon-title">
        {title}
      </h1>
      {step !== undefined && (
        <p className="lc-liff-header__lead">
          ステップ {step} / {STEP_COUNT}
        </p>
      )}
      {lead && <p className="lc-liff-header__lead">{lead}</p>}
    </header>
  );
}

export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <div className="lc-salon-back">
      <Button variant="tertiary" icon="chevron-left" onClick={onClick}>
        {children}
      </Button>
    </div>
  );
}

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="lc-liff-section">
      <LoadingState label={label} />
    </div>
  );
}

export function ErrorBlock({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className="lc-liff-section">
      <ErrorState
        title={title}
        description="通信の状態を確かめて、もう一度お試しください。"
        action={
          <Button variant="secondary" icon="refresh" onClick={onRetry}>
            もう一度読み込む
          </Button>
        }
      />
    </div>
  );
}

/** スタッフの写真。無いときは名前の頭文字。名前は隣に文字で出すので alt は空 */
export function Avatar({ name, src, label }: { name: string; src: string | null; label?: string }) {
  return (
    <span className="lc-salon-avatar" aria-hidden="true">
      {src ? <img src={src} alt="" width={48} height={48} /> : (label ?? name.slice(0, 1))}
    </span>
  );
}
