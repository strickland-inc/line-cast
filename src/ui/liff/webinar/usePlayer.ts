// 動画の再生。iOS は native HLS、それ以外は hls.js を使う側のときだけ動的に読む。
// ライブは時計（期待位置）が真で、動画は従う側。見逃し再生とプレビューは動画の時間が真。
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DRIFT_TOLERANCE, buildPlaylistUrl, followsVideoClock } from './helpers';

export type PlayerError = 'unsupported' | 'load';

export interface UsePlayerOptions {
  videoRef: RefObject<HTMLVideoElement | null>;
  playlistUrl: string;
  preview: boolean;
  replay: boolean;
  durationSeconds: number;
  /** 期待位置（秒）。ライブの時計 */
  getExpected: () => number;
  /** 配信が終わったら false にする（再同期とやり直しを止める） */
  active: boolean;
}

export interface PlayerControls {
  muted: boolean;
  paused: boolean;
  /** 自動再生は始まったが、音声はまだ利用者の操作待ち */
  needsTap: boolean;
  error: PlayerError | null;
  toggleMute: () => void;
  unmuteAndPlay: () => void;
  togglePlay: () => void;
  retry: () => void;
}

interface HlsInstance {
  destroy: () => void;
}

export function usePlayer(options: UsePlayerOptions): PlayerControls {
  const { videoRef, playlistUrl, preview, replay, durationSeconds, active } = options;
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(true);
  const [needsTap, setNeedsTap] = useState(false);
  const [error, setError] = useState<PlayerError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const expectedRef = useRef(options.getExpected);
  expectedRef.current = options.getExpected;
  const activeRef = useRef(active);
  activeRef.current = active;
  const ownsClock = !followsVideoClock(preview, replay);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const v: HTMLVideoElement = video;
    let hls: HlsInstance | null = null;
    let cancelled = false;
    const cleanups: Array<() => void> = [];
    const listen = (type: string, handler: () => void, once = false) => {
      v.addEventListener(type, handler, once ? { once: true } : undefined);
      cleanups.push(() => v.removeEventListener(type, handler));
    };

    async function setup() {
      setError(null);
      const url = buildPlaylistUrl({ playlistUrl, preview, replay, expected: expectedRef.current() });
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = url;
        listen('error', () => setError('load'));
      } else {
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (!Hls.isSupported()) {
          setError('unsupported');
          return;
        }
        const instance = new Hls();
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) setError('load');
        });
        instance.loadSource(url);
        instance.attachMedia(v);
        hls = instance;
      }
      v.muted = true;
      setMuted(true);
      const seekAndPlay = () => {
        v.currentTime = ownsClock ? expectedRef.current() : 0;
        v.play().then(() => setNeedsTap(true), () => setNeedsTap(true));
      };
      if (v.readyState >= 1) seekAndPlay();
      else listen('loadedmetadata', seekAndPlay, true);
      listen('play', () => setPaused(false));
      listen('pause', () => setPaused(true));
      if (!ownsClock) return;

      // iOS の native HLS は loadedmetadata 直後の currentTime 代入が 0 に巻き戻ることがある。
      // 再生が立ち上がるイベントで位置を確かめ、ずれていたら入れ直して途中参加を保証する
      const verifyPosition = () => {
        const pos = expectedRef.current();
        if (pos > DRIFT_TOLERANCE && Math.abs(v.currentTime - pos) >= DRIFT_TOLERANCE) v.currentTime = pos;
      };
      listen('canplay', verifyPosition);
      listen('playing', verifyPosition);
      // ライブに一時停止は無い。イヤホンを外した・経路が変わったなどの OS 起因の pause は再生へ戻し、
      // 戻ったあとの位置はドリフト補正が追いつかせる。終了後とバックグラウンドは戻さない
      const resumable = () => activeRef.current && document.visibilityState === 'visible' && expectedRef.current() < durationSeconds;
      listen('pause', () => {
        if (!resumable()) return;
        setTimeout(() => {
          if (v.paused && resumable()) void v.play().catch(() => undefined);
        }, 300);
      });
    }
    void setup();
    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
      hls?.destroy();
    };
  }, [videoRef, playlistUrl, preview, replay, durationSeconds, ownsClock, attempt]);

  // タブへ戻ったとき、ライブ位置へ入れ直して再生を続ける。バックグラウンド復帰でブラウザが muted に戻すことがある
  useEffect(() => {
    if (!ownsClock || !active) return;
    const onVisible = () => {
      const v = videoRef.current;
      if (document.visibilityState !== 'visible' || !v) return;
      v.currentTime = expectedRef.current();
      void v.play().catch(() => undefined);
      setMuted(v.muted);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [videoRef, ownsClock, active]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    setNeedsTap(false);
    void v.play().catch(() => undefined);
  }, [videoRef]);

  const unmuteAndPlay = useCallback(() => {
    const v = videoRef.current;
    if (v) {
      v.muted = false;
      setMuted(false);
      void v.play().catch(() => undefined);
    }
    setNeedsTap(false);
  }, [videoRef]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
  }, [videoRef]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { muted, paused, needsTap, error, toggleMute, unmuteAndPlay, togglePlay, retry };
}
