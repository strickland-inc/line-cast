// `?page=webinar&slug=<slug>`。自動ウェビナー（疑似ライブ）。FriendGate の中で描かれる。
// 入場できるのはプレビュー（?preview=1）か、この回を予約した本人だけ。時刻の権威はサーバー。
import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../index';
import '../../../styles/pages/liff/webinar.css';
import { LiffApiError } from '../api';
import type { LiffPageContext } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain } from '../views';
import * as api from './api';
import { formatSession, isAdmitted, loadErrorMessage } from './helpers';
import { LiveRoom } from './LiveRoom';
import { SessionPicker } from './SessionPicker';
import type { WebinarState } from './types';
import { useCountdown } from './useCountdown';
import { WaitingRoom } from './WaitingRoom';

export interface WebinarPageProps {
  ctx: LiffPageContext;
  slug: string;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; status: number | null }
  | { kind: 'ready'; state: WebinarState; receivedAt: number; loadId: number };

export default function WebinarPage({ ctx, slug }: WebinarPageProps) {
  const { params } = ctx.session;
  const preview = params.get('preview') === '1';
  const admissionSession = params.get('sessionStartAt');
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState(false);

  const load = useCallback(async () => {
    try {
      const state = await api.fetchState(ctx, slug, admissionSession);
      setPhase((prev) => ({ kind: 'ready', state, receivedAt: performance.now(), loadId: (prev.kind === 'ready' ? prev.loadId : 0) + 1 }));
    } catch (err) {
      setPhase({ kind: 'error', status: err instanceof LiffApiError ? err.status : null });
    }
  }, [ctx, slug, admissionSession]);

  useEffect(() => {
    void load();
  }, [load]);

  const register = async (sessionStartAt: number) => {
    if (registering) return;
    setRegistering(true);
    setRegisterError(false);
    try {
      await api.registerSession(ctx, slug, sessionStartAt);
      // 今の回を開始 5 分以内に予約したときは、サーバーの予約判定を通して再生へ切り替わる
      await load();
    } catch {
      setRegisterError(true);
    } finally {
      setRegistering(false);
    }
  };

  if (phase.kind === 'loading') return <LiffLoadingView />;
  if (phase.kind === 'error') {
    return (
      <LiffErrorView
        title="ウェビナーを開けません"
        message={loadErrorMessage(phase.status)}
        action={phase.status === 404 ? undefined : <Button variant="secondary" fullWidth onClick={() => { setPhase({ kind: 'loading' }); void load(); }}>もう一度読み込む</Button>}
      />
    );
  }
  const { state, receivedAt, loadId } = phase;
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (state.live) {
    if (isAdmitted(preview, state.registeredForThisSession)) {
      return <LiveRoom key={loadId} ctx={ctx} slug={slug} state={state} preview={preview} receivedAt={receivedAt} />;
    }
    const elapsed = Math.max(1, Math.floor((state.offsetSeconds + (performance.now() - receivedAt) / 1000) / 60));
    return (
      <SessionPicker
        title={state.title}
        upcoming={state.upcoming ?? []}
        registeredSessionAt={state.registeredSessionAt ?? null}
        registering={registering}
        registerError={registerError}
        onRegister={(t) => void register(t)}
        liveElapsedMinutes={elapsed}
        nowSeconds={nowSeconds}
      />
    );
  }
  if (state.waiting) return <WaitingRoom key={loadId} ctx={ctx} slug={slug} state={state} onStart={() => void load()} />;
  return (
    <PickerOrIdle
      state={state}
      registering={registering}
      registerError={registerError}
      onRegister={(t) => void register(t)}
      onStart={() => void load()}
      nowSeconds={nowSeconds}
    />
  );
}

interface PickerOrIdleProps {
  state: Extract<WebinarState, { live: false; waiting?: undefined }>;
  registering: boolean;
  registerError: boolean;
  onRegister: (t: number) => void;
  onStart: () => void;
  nowSeconds: number;
}

/** 予約メニュー、または開催予定が無いときの待機画面。開始時刻になったら読み直す */
function PickerOrIdle({ state, registering, registerError, onRegister, onStart, nowSeconds }: PickerOrIdleProps) {
  const countdown = useCountdown(state.nextSessionAt, onStart);
  if ((state.upcoming?.length ?? 0) > 0) {
    return (
      <SessionPicker
        title={state.title}
        upcoming={state.upcoming ?? []}
        registeredSessionAt={state.registeredSessionAt ?? null}
        registering={registering}
        registerError={registerError}
        onRegister={onRegister}
        liveElapsedMinutes={null}
        nowSeconds={nowSeconds}
      />
    );
  }
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center">
        <p className="lc-liff-header__lead">次回のライブ配信</p>
        <h1 className="lc-liff-card__title">{state.title}</h1>
        {state.nextSessionAt !== null ? (
          <>
            <p className="lc-liff-card__text">{formatSession(state.nextSessionAt)} 開始</p>
            <p className="lc-wb-count" role="timer">{countdown}</p>
            <p className="lc-liff-card__note">開始時刻になると自動で始まります</p>
          </>
        ) : (
          <p className="lc-liff-card__text">次回の開催は未定です。</p>
        )}
      </div>
    </LiffMain>
  );
}
