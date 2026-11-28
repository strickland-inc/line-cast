// 開始 10 分前からの待機ルーム。開始前のコメント（負の atSeconds）が壁時計で流れる。
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Notification, StatusBadge, TextField } from '../../index';
import type { LiffPageContext } from '../session';
import * as api from './api';
import { ChatLog } from './ChatLog';
import { COMMENT_MAX_LENGTH, advanceFeed, appendChat, expectedPosition } from './helpers';
import type { ChatItem, WaitingState } from './types';
import { useCountdown } from './useCountdown';

export interface WaitingRoomProps {
  ctx: LiffPageContext;
  slug: string;
  state: WaitingState;
  onStart: () => void;
}

export function WaitingRoom({ ctx, slug, state, onStart }: WaitingRoomProps) {
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [error, setError] = useState(false);
  // 位置は壁時計基準（バックグラウンドで performance.now が止まる端末でもカウントダウンとずれない）
  const receivedAt = useRef(Date.now());
  const cursor = useRef({ comment: 0, cta: 0 });
  const position = useCallback(() => expectedPosition(state.offsetSeconds, Date.now() - receivedAt.current), [state.offsetSeconds]);
  const countdown = useCountdown(state.nextSessionAt, onStart);

  useEffect(() => {
    const timer = setInterval(() => {
      const feed = advanceFeed({ comments: state.comments, ctas: [], cursor: cursor.current, position: position(), keyPrefix: 'w' });
      cursor.current = feed.cursor;
      if (feed.items.length > 0) setChat((prev) => appendChat(prev, feed.items));
    }, 1000);
    return () => clearInterval(timer);
  }, [state.comments, position]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput('');
    setError(false);
    setChat((prev) => [...prev, { key: `u-${Date.now()}`, authorName: 'あなた', body: text, mine: true }]);
    // 待機ルームでは次回の回に、負の位置で投稿する
    api.sendComment(ctx, slug, { sessionStartAt: state.nextSessionAt, atSeconds: Math.floor(position()), body: text }).catch(() => setError(true));
  };

  return (
    <main id="main" className="lc-wb lc-wb--room">
      <div className="lc-wb-stage lc-wb-stage--waiting">
        <div className="lc-wb-stage__badge"><StatusBadge tone="info">まもなく開始</StatusBadge></div>
        <h1 className="lc-wb-stage__title">{state.title}</h1>
        <p className="lc-wb-stage__count" role="timer" aria-label={`開始まで ${countdown}`}>{countdown}</p>
        <p>で配信が始まります</p>
      </div>
      <section className="lc-wb-chat" aria-labelledby="wb-chat-title">
        <h2 id="wb-chat-title" className="lc-visually-hidden">コメント</h2>
        <ChatLog items={chat} />
      </section>
      <form className="lc-wb-composer" onSubmit={submit}>
        <TextField label="コメントを入力" value={input} onChange={(e) => setInput(e.target.value)} maxLength={COMMENT_MAX_LENGTH} autoComplete="off" enterKeyHint="send" />
        <Button type="submit">送信</Button>
        {error && <Notification type="error" title="コメントを送れませんでした" headingLevel={3} className="lc-wb-composer__error">通信の状態を確かめて、もう一度送ってください。</Notification>}
      </form>
    </main>
  );
}

