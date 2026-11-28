// 未対応の一覧。1行が1人の友だちで、押すと個別チャットへ移る。
// 1時間以上の待ちは、赤字に加えて「1時間以上」の文と印を付ける（色だけにしない）。
import { Link } from '@void/react';
import type { Href } from 'void/routes';
import { FriendAvatar } from '../crm/Avatar';
import { StatusBadge } from '../feedback';
import { Icon } from '../Icon';
import { formatWaitAgo, INBOX_LONG_WAIT_MINUTES } from './inboxQuery';
import type { InboxPreview, InboxRowView } from '../../server/inbound/inbox-views';

function Preview({ preview }: { preview: InboxPreview }) {
  if (preview.kind === 'image') {
    return <img className="lc-inbox-row__image" src={preview.src} alt="送られた画像" loading="lazy" />;
  }
  if (preview.kind === 'label') return <span className="lc-inbox-row__label">[{preview.label}]</span>;
  return <span className="lc-inbox-row__text">{preview.text}</span>;
}

export function chatHref(friendId: string): Href {
  return `/admin/chats?friend=${encodeURIComponent(friendId)}&unanswered=1` as Href;
}

export function InboxRow({ row }: { row: InboxRowView }) {
  const long = row.waitMinutes >= INBOX_LONG_WAIT_MINUTES;
  const name = row.displayName?.trim() ? row.displayName : '(名前なし)';
  return (
    <li className="lc-inbox-list__item">
      <Link href={chatHref(row.friendId)} className="lc-inbox-row">
        <FriendAvatar name={row.displayName} pictureUrl={row.pictureUrl} />
        <span className="lc-inbox-row__main">
          <span className="lc-inbox-row__head">
            <span className="lc-inbox-row__name">{name}</span>
            <StatusBadge tone="neutral" icon="person">
              {row.accountName}
            </StatusBadge>
            {row.autoReplied && (
              <StatusBadge tone="info" icon="refresh">
                auto返答済
              </StatusBadge>
            )}
          </span>
          <span className="lc-inbox-row__preview">
            <span className="lc-visually-hidden">最後の受信：</span>
            <Preview preview={row.preview} />
          </span>
        </span>
        <span className={long ? 'lc-inbox-row__wait lc-inbox-row__wait--long' : 'lc-inbox-row__wait'}>
          <Icon name="clock" size={20} />
          <time>{formatWaitAgo(row.waitMinutes)}</time>
          {long && <span className="lc-inbox-row__long">1時間以上</span>}
        </span>
        <span className="lc-visually-hidden">（個別チャットを開く）</span>
      </Link>
    </li>
  );
}

export function InboxList({ rows }: { rows: InboxRowView[] }) {
  return (
    <ul className="lc-inbox-list" role="list" aria-label="未対応の友だち">
      {rows.map((row) => (
        <InboxRow key={row.friendId} row={row} />
      ))}
    </ul>
  );
}
