// ライブ・見逃し再生・プレビューの視聴画面。動画を上に置いたまま、コメントと CTA を下に流す。
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Notification, StatusBadge, TextField, VisuallyHidden } from '../../index';
import type { LiffPageContext } from '../session';
import * as api from './api';
import { ChatLog } from './ChatLog';
import { CtaSheet } from './CtaSheet';
import {
  COMMENT_MAX_LENGTH,
  HEARTBEAT_MS,
  PREVIEW_RATES,
  advanceFeed,
  appendChat,
  didRewind,
  expectedPosition,
  followsVideoClock,
  funnelBody,
  heartbeatPosition,
  isHttpUrl,
  needsDriftCorrection,
  shouldTrackFunnel,
} from './helpers';
import type { ChatItem, CtaCard, FunnelEventType, LiveState, SheetState } from './types';
import { usePlayer } from './usePlayer';

export interface LiveRoomProps {
  ctx: LiffPageContext;
  slug: string;
  state: LiveState;
  preview: boolean;
  /** この state を受け取った時刻（performance.now()）。期待位置の起点 */
  receivedAt: number;
}

function openExternal(ctx: LiffPageContext, url: string): void {
  if (!isHttpUrl(url)) return;
  if (ctx.session.liff.isInClient()) ctx.session.liff.openWindow({ url, external: true });
  else window.open(url, '_blank', 'noopener');
}

export function LiveRoom({ ctx, slug, state, preview, receivedAt }: LiveRoomProps) {
  const replay = state.replay === true;
  const ownsVideoClock = followsVideoClock(preview, replay);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [commentError, setCommentError] = useState(false);
  const [ended, setEnded] = useState(false);
  const [rate, setRate] = useState<number>(1);
  const [activeCta, setActiveCta] = useState<CtaCard | null>(null);
  const [legacyCtaVisible, setLegacyCtaVisible] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const cursorRef = useRef({ comment: 0, cta: 0 });
  const lastPositionRef = useRef(0);
  const rateRef = useRef(1);
  rateRef.current = rate;
  const openCtaRef = useRef<(card: CtaCard) => void>(() => undefined);

  const getExpected = useCallback(() => expectedPosition(state.offsetSeconds, performance.now() - receivedAt), [state.offsetSeconds, receivedAt]);
  const getPosition = useCallback(
    () => (ownsVideoClock ? (videoRef.current?.currentTime ?? 0) : getExpected()),
    [ownsVideoClock, getExpected],
  );

  const player = usePlayer({
    videoRef,
    playlistUrl: state.playlistUrl,
    preview,
    replay,
    durationSeconds: state.durationSeconds,
    getExpected,
    active: !ended,
  });

  const track = useCallback(
    (eventType: FunnelEventType, card: CtaCard, fieldName = '') => {
      if (!shouldTrackFunnel({ preview, live: true, sessionStartAt: state.sessionStartAt })) return;
      api.sendFunnelEvent(ctx, slug, funnelBody(state.sessionStartAt, eventType, card, fieldName));
    },
    [ctx, slug, preview, state.sessionStartAt],
  );

  // 1 秒ごと: 終了判定、ドリフト補正、台本のコメントと CTA カードの流し込み
  useEffect(() => {
    const timer = setInterval(() => {
      const video = videoRef.current;
      const position = getPosition();
      if (ownsVideoClock && didRewind(position, lastPositionRef.current)) {
        cursorRef.current = { comment: 0, cta: 0 };
        setChat([]);
        setLegacyCtaVisible(false);
        setActiveCta(null);
      }
      lastPositionRef.current = position;
      if (preview && video && video.playbackRate !== rateRef.current) video.playbackRate = rateRef.current;
      if (!preview && (position >= state.durationSeconds || (replay && video?.ended))) {
        setEnded(true);
        video?.pause();
        clearInterval(timer);
        return;
      }
      if (!ownsVideoClock && video && needsDriftCorrection({ readyState: video.readyState, currentTime: video.currentTime, expected: position })) {
        video.currentTime = position;
      }
      const feed = advanceFeed({ comments: state.comments, ctas: state.ctas ?? [], cursor: cursorRef.current, position, keyPrefix: 's' });
      cursorRef.current = feed.cursor;
      for (const card of feed.newCards) {
        track('cta_impression', card);
        setActiveCta(card);
        setAnnounce(`案内が届きました：${card.title}`);
        // autoOpen: カードが出ると同時にフォームを開く
        if (card.autoOpen && card.kind === 'form') openCtaRef.current(card);
      }
      if (feed.items.length > 0) setChat((prev) => appendChat(prev, feed.items));
      // cta_json の下部ボタンは、CTA カードを持たないウェビナーだけが使う
      if ((state.ctas ?? []).length === 0 && state.cta && position >= state.cta.showAtSeconds) setLegacyCtaVisible(true);
    }, 1000);
    return () => clearInterval(timer);
  }, [state, preview, replay, ownsVideoClock, getPosition, track]);

  // ハートビート。配信が終わったら止める。プレビューは送らない（分析を汚さない）
  useEffect(() => {
    if (ended || preview) return;
    const timer = setInterval(() => {
      api.sendHeartbeat(ctx, slug, state.sessionStartAt, heartbeatPosition(getPosition(), state.durationSeconds));
    }, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [ctx, slug, state.sessionStartAt, state.durationSeconds, getPosition, ended, preview]);

  const openCta = (card: CtaCard) => {
    if (!preview) api.sendCtaClick(ctx, slug, state.sessionStartAt, card.id);
    if (card.kind === 'url' && card.url) {
      openExternal(ctx, card.url);
      return;
    }
    if (card.kind !== 'form' || !card.formId) return;
    const formId = card.formId;
    track('form_open', card);
    setSheet({ cta: card, phase: 'loading' });
    if (!preview) api.sendFormOpened(ctx, formId);
    api
      .fetchForm(formId)
      .then((def) => {
        // 閉じられた・別のカードに替わったあとの遅れた応答で上書きしない
        setSheet((prev) => (prev && prev.phase === 'loading' && prev.cta.id === card.id ? { cta: card, phase: 'form', def } : prev));
      })
      .catch(() => {
        setSheet((prev) =>
          prev && prev.phase === 'loading' && prev.cta.id === card.id
            ? { cta: card, phase: 'error', message: 'フォームを読み込めませんでした。もう一度お試しください。' }
            : prev,
        );
      });
  };
  openCtaRef.current = openCta;

  const clickLegacyCta = () => {
    if (!state.cta) return;
    if (!preview) api.sendCtaClick(ctx, slug, state.sessionStartAt);
    openExternal(ctx, state.cta.url);
  };

  const submitComment = (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    const atSeconds = Math.floor(getExpected());
    setInput('');
    setCommentError(false);
    setChat((prev) => [...prev, { key: `u-${Date.now()}`, authorName: 'あなた', body: text, mine: true }]);
    api.sendComment(ctx, slug, { sessionStartAt: state.sessionStartAt, atSeconds, body: text }).catch(() => setCommentError(true));
  };

  const badge = preview ? (
    <StatusBadge tone="neutral">プレビュー</StatusBadge>
  ) : replay ? (
    <StatusBadge tone="neutral">見逃し配信</StatusBadge>
  ) : (
    <StatusBadge tone="danger" icon="dot">
      ライブ配信中
    </StatusBadge>
  );
  const label = replay ? '再生' : '音声';

  return (
    <main id="main" className="lc-wb lc-wb--room">
      <div className="lc-wb-stage">
        <video ref={videoRef} className="lc-wb-video" playsInline controls={preview} aria-label={`${state.title}の動画`} />
        {!ended && <div className="lc-wb-stage__badge">{badge}</div>}
        {player.error && !ended && (
          <div className="lc-wb-stage__overlay" role="alert">
            <p>{player.error === 'unsupported' ? 'この端末では動画を再生できません。' : '動画を読み込めませんでした。'}</p>
            {player.error === 'load' && (
              <Button variant="secondary" size="md" onClick={player.retry}>
                もう一度読み込む
              </Button>
            )}
          </div>
        )}
        {!player.error && player.needsTap && player.muted && !ended && (
          <div className="lc-wb-stage__overlay">
            <Button variant="primary" size="lg" onClick={player.unmuteAndPlay}>
              タップして音声をオンにする
            </Button>
          </div>
        )}
        {ended && (
          <div className="lc-wb-stage__overlay" role="status">
            <p className="lc-wb-stage__end">配信は終了しました</p>
            <p>ご視聴ありがとうございました</p>
          </div>
        )}
      </div>

      {!ended && !preview && (
        <div className="lc-wb-bar">
          <Button variant="secondary" onClick={player.toggleMute}>
            {player.muted ? `${label}をオンにする` : `${label}をオフにする`}
          </Button>
          {replay && (
            <Button variant="secondary" onClick={player.togglePlay}>
              {player.paused ? '再生する' : '一時停止する'}
            </Button>
          )}
          {!replay && player.paused && !player.error && (
            <Button variant="secondary" onClick={player.togglePlay}>
              再生する
            </Button>
          )}
        </div>
      )}

      {preview && (
        <div className="lc-wb-bar" role="group" aria-label="再生速度">
          {PREVIEW_RATES.map((r) => (
            <Button
              key={r}
              variant={rate === r ? 'primary' : 'secondary'}
              aria-pressed={rate === r}
              onClick={() => {
                if (videoRef.current) videoRef.current.playbackRate = r;
                setRate(r);
              }}
            >
              {r}倍速
            </Button>
          ))}
        </div>
      )}

      <h1 className="lc-wb-title">{state.title}</h1>
      <VisuallyHidden>
        <span role="status" aria-live="polite">
          {announce}
        </span>
      </VisuallyHidden>

      <section className="lc-wb-chat" aria-labelledby="wb-chat-title">
        <h2 id="wb-chat-title" className="lc-visually-hidden">
          コメント
        </h2>
        <ChatLog items={chat} onOpenCta={openCta} />
      </section>

      {activeCta ? (
        <div className="lc-wb-cta-bar">
          <Button fullWidth onClick={() => openCta(activeCta)}>
            {activeCta.buttonLabel}
          </Button>
        </div>
      ) : legacyCtaVisible && state.cta ? (
        <div className="lc-wb-cta-bar">
          <Button fullWidth onClick={clickLegacyCta}>
            {state.cta.label}
          </Button>
        </div>
      ) : null}

      {!ended && !replay && (
        <form className="lc-wb-composer" onSubmit={submitComment}>
          <TextField
            label="コメントを入力"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={COMMENT_MAX_LENGTH}
            autoComplete="off"
            enterKeyHint="send"
          />
          <Button type="submit">送信</Button>
          {commentError && (
            <Notification type="error" title="コメントを送れませんでした" headingLevel={3} className="lc-wb-composer__error">
              通信の状態を確かめて、もう一度送ってください。
            </Notification>
          )}
        </form>
      )}

      <CtaSheet
        ctx={ctx}
        slug={slug}
        sheet={sheet}
        onFunnel={(eventType, fieldName) => sheet && track(eventType, sheet.cta, fieldName)}
        onClose={() => setSheet(null)}
        onSubmitted={(def) => setSheet((prev) => (prev ? { cta: prev.cta, phase: 'done', def } : prev))}
      />
    </main>
  );
}
