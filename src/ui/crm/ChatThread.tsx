// 個別チャットの中央。名前と対応状況、状態を変えるボタン、メッセージ（日付の区切りつき）、送信欄。
// 新しいメッセージが届いたら一番下までスクロールする（自分が上を読んでいるときは動かさない）。
import { Link } from '@void/react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { Href } from 'void/routes';
import { Button } from '../Button';
import { Notification } from '../feedback';
import { ChatBubble } from '../layout';
import { FriendAvatar } from './Avatar';
import { ChatComposer } from './ChatComposer';
import { ChatStatusBadge, asChatStatus, type ChatStatus } from './ChatStatusBadge';
import { displayNameOf, formatDate, formatTime, isRichMenuSwitch, isoTime } from './format';
import { MessageContent } from './MessageContent';
import { useCrmAction } from './useCrmAction';

export interface ThreadMessage {
  id: string;
  direction: string;
  messageType: string;
  content: string;
  createdAt: string;
}

type Item =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'message'; key: string; message: ThreadMessage }
  | { kind: 'switch'; key: string; count: number; at: string };

/** 日付の区切りを入れ、同じ日に続いたリッチメニュー切替を1行にまとめる */
export function threadItems(messages: ThreadMessage[]): Item[] {
  const items: Item[] = [];
  let lastDate = '';
  for (const m of messages) {
    const date = formatDate(m.createdAt);
    if (date !== lastDate) {
      items.push({ kind: 'date', key: `d-${date}-${m.id}`, label: date });
      lastDate = date;
    }
    if (m.direction === 'incoming' && isRichMenuSwitch(m.messageType, m.content)) {
      const prev = items[items.length - 1];
      if (prev?.kind === 'switch') {
        prev.count += 1;
        prev.at = m.createdAt;
      } else {
        items.push({ kind: 'switch', key: `s-${m.id}`, count: 1, at: m.createdAt });
      }
      continue;
    }
    items.push({ kind: 'message', key: m.id, message: m });
  }
  return items;
}

const statusActions: Array<{ status: ChatStatus; label: string }> = [
  { status: 'unread', label: '未読に戻す' },
  { status: 'in_progress', label: '対応中にする' },
  { status: 'resolved', label: '解決済にする' },
];

export interface ChatThreadProps {
  friendId: string;
  friendName: string | null;
  pictureUrl: string | null;
  status: string;
  messages: ThreadMessage[];
  /** 「次の未対応」 link when the list shows only unanswered conversations. */
  nextHref?: string | null;
  backHref: string;
}

export function ChatThread({ friendId, friendName, pictureUrl, status, messages, nextHref, backHref }: ChatThreadProps) {
  const name = displayNameOf(friendName);
  const current = asChatStatus(status);
  const change = useCrmAction('ステータスの更新に失敗しました。');
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const items = useMemo(() => threadItems(messages), [messages]);
  const lastId = messages[messages.length - 1]?.id;

  // 開いたときと、新しいメッセージが来たときに下へ。読んでいる途中（下から離れている）なら動かさない
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  useEffect(() => {
    atBottom.current = true;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [friendId]);

  return (
    <section className="lc-crm-thread" aria-labelledby="chat-thread-title">
      <div className="lc-crm-thread__header">
        <Link href={backHref as Href} className="lc-crm-thread__back">
          会話の一覧へ戻る
        </Link>
        <div className="lc-crm-thread__who">
          <FriendAvatar name={friendName} pictureUrl={pictureUrl} size="md" />
          <h2 className="lc-crm-thread__title" id="chat-thread-title">
            {name}
          </h2>
          <ChatStatusBadge status={current} />
        </div>
        <div className="lc-crm-thread__actions" role="group" aria-label="対応状況の変更">
          {statusActions
            .filter((a) => a.status !== current)
            .map((a) => (
              <Button
                key={a.status}
                variant="secondary"
                size="sm"
                disabled={change.pending}
                onClick={() => void change.run('/admin/chats?setStatus', { friendId, status: a.status })}
              >
                {a.label}
              </Button>
            ))}
          {nextHref && (
            <Link href={nextHref as Href} className="lc-crm-more">
              次の未対応へ
            </Link>
          )}
        </div>
      </div>
      {change.error && (
        <Notification type="error" title="ステータスを更新できませんでした" headingLevel={3} onDismiss={change.reset}>
          <p>{change.error}</p>
        </Notification>
      )}
      <div
        ref={scroller}
        className="lc-crm-thread__messages"
        role="log"
        aria-label={`${name}さんとのメッセージ`}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {items.length === 0 ? (
          <p className="lc-crm-empty-line lc-crm-thread__empty">メッセージはまだありません。</p>
        ) : (
          <ol className="lc-crm-thread__list" role="list">
            {items.map((item) => {
              if (item.kind === 'date') {
                return (
                  <li key={item.key} className="lc-crm-thread__date">
                    <span>{item.label}</span>
                  </li>
                );
              }
              if (item.kind === 'switch') {
                return (
                  <li key={item.key} className="lc-crm-thread__system">
                    リッチメニュー切替{item.count > 1 ? ` ×${item.count}` : ''} · <time dateTime={isoTime(item.at)}>{formatTime(item.at)}</time>
                  </li>
                );
              }
              const m = item.message;
              const incoming = m.direction === 'incoming';
              return (
                <li key={item.key} className={incoming ? 'lc-crm-thread__row' : 'lc-crm-thread__row lc-crm-thread__row--out'}>
                  <ChatBubble
                    direction={incoming ? 'in' : 'out'}
                    sender={incoming ? `${name}さん` : '送信'}
                    dateTime={isoTime(m.createdAt)}
                    timeLabel={formatTime(m.createdAt)}
                  >
                    <MessageContent type={m.messageType} content={m.content} />
                  </ChatBubble>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <ChatComposer
        friendId={friendId}
        friendName={name}
        autoFocus
        onSent={() => {
          atBottom.current = true;
        }}
      />
    </section>
  );
}
