// 未対応の一覧の自動更新。30秒ごとに loader を動かし直す（router.refresh）。
// 画面が隠れると止め（hidden）、5分間操作が無いと止める（idle）。
// 前の更新が終わるまで次を出さない。止まっている間は画面に「自動更新を一時停止中」と「再開」を出す。
import { useRouter } from '@void/react';
import { useCallback, useEffect, useRef, useState } from 'react';

export const INBOX_POLL_INTERVAL_MS = 30_000;
export const INBOX_IDLE_MS = 5 * 60_000;

export type InboxPollingState = 'running' | 'hidden' | 'idle';

/** 入力として数えるもの。スクロールは数えない */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus'] as const;

export function useInboxPolling(intervalMs: number = INBOX_POLL_INTERVAL_MS, idleMs: number = INBOX_IDLE_MS) {
  const router = useRouter();
  const [state, setState] = useState<InboxPollingState>('running');
  const lastActivity = useRef(Date.now());
  const inFlight = useRef(false);
  const current = useRef<InboxPollingState>('running');
  current.current = state;

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await router.refresh({ preserveScroll: true } as never);
    } catch {
      // 失敗は loader が loadFailed で画面に出す。次の周期でもう一度試す
    } finally {
      inFlight.current = false;
    }
  }, [router]);

  const resume = useCallback(() => {
    lastActivity.current = Date.now();
    setState(document.visibilityState === 'hidden' ? 'hidden' : 'running');
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (document.visibilityState === 'hidden') setState('hidden');
    const onActivity = () => {
      lastActivity.current = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (current.current === 'running') setState('hidden');
        return;
      }
      lastActivity.current = Date.now();
      if (current.current === 'hidden') {
        // 戻ってきたら、すぐ最新にする
        setState('running');
        void refresh();
      }
    };
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    if (state !== 'running') return;
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > idleMs) {
        setState('idle');
        return;
      }
      void refresh();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [state, intervalMs, idleMs, refresh]);

  return { state, resume };
}
