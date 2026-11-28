// 個別チャットの新着の自動更新。GET /admin/chats/updates を数秒ごとに呼び、loader が返した版と違えば
// router.refresh() で loader を読み直す。タブが隠れると止め（hidden）、
// 5分間操作が無いと止める（idle）。前の確認が返るまで次を出さず、止めるときは AbortController で中断する。
import { useRouter } from '@void/react';
import { useCallback, useEffect, useRef, useState } from 'react';

export const CHAT_POLL_INTERVAL_MS = 5_000;
export const CHAT_IDLE_MS = 5 * 60_000;

export type PollingState = 'running' | 'hidden' | 'idle' | 'error';

export interface ChatVersions {
  list: string;
  thread: string | null;
}

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus'] as const;

export function useChatPolling(versions: ChatVersions | null, friendId: string | null) {
  const router = useRouter();
  const [state, setState] = useState<PollingState>('running');
  const lastActivity = useRef(Date.now());
  const inFlight = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const current = useRef(versions);
  current.current = versions;

  const resume = useCallback(() => {
    lastActivity.current = Date.now();
    failures.current = 0;
    setState(document.visibilityState === 'hidden' ? 'hidden' : 'running');
  }, []);

  useEffect(() => {
    const onActivity = () => {
      lastActivity.current = Date.now();
      setState((s) => (s === 'idle' ? 'running' : s));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        inFlight.current?.abort();
        setState((s) => (s === 'running' ? 'hidden' : s));
      } else {
        lastActivity.current = Date.now();
        setState((s) => (s === 'hidden' ? 'running' : s));
      }
    };
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (state !== 'running' || !versions) return;
    const tick = async () => {
      if (inFlight.current) return;
      if (Date.now() - lastActivity.current > CHAT_IDLE_MS) {
        setState('idle');
        return;
      }
      const controller = new AbortController();
      inFlight.current = controller;
      try {
        const query = friendId ? `?friend=${encodeURIComponent(friendId)}` : '';
        const res = await fetch(`/admin/chats/updates${query}`, {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const body = (await res.json()) as { data?: ChatVersions };
        failures.current = 0;
        const seen = current.current;
        if (body.data && seen && (body.data.list !== seen.list || body.data.thread !== seen.thread)) {
          await router.refresh({ preserveScroll: true } as never);
        }
      } catch (error) {
        if ((error as { name?: string }).name === 'AbortError') return;
        failures.current += 1;
        // 3回続けて失敗したら止め、画面に出す（黙って止まらない）
        if (failures.current >= 3) setState('error');
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    };
    const timer = window.setInterval(() => void tick(), CHAT_POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [state, versions, friendId, router]);

  return { state, resume };
}
