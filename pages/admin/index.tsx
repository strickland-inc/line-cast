// /admin（ホーム）。未対応・友だち・配信の3枚のカード。データは index.server.ts の loader。
import '../../src/styles/pages/crm.css';
import { Link } from '@void/react';
import { Suspense, use } from 'react';
import type { Href } from 'void/routes';
import { Card, EmptyState, LinkButton, LoadingState, Notification, PageHeader, StatusBadge, type BadgeTone } from '../../src/ui';
import { FriendAvatar } from '../../src/ui/crm/Avatar';
import {
  displayNameOf,
  formatCount,
  formatDateTime,
  formatDelta,
  formatRelative,
  isoTime,
  messagePreview,
} from '../../src/ui/crm/format';
import type { Props } from './index.server';

type Summary = NonNullable<Props['summary']>;
type LineResult = Awaited<NonNullable<Props['line']>>;

const broadcastStatus: Record<string, { label: string; tone: BadgeTone }> = {
  scheduled: { label: '予約済み', tone: 'info' },
  sending: { label: '送信中', tone: 'warning' },
};

function UnansweredCard({ summary }: { summary: Summary }) {
  const { total, rows } = summary.unanswered;
  return (
    <Card
      title="未対応"
      actions={
        <Link href={'/admin/notifications' as Href} className="lc-crm-more">
          すべて見る
        </Link>
      }
    >
      <p className="lc-crm-figure">
        <span className="lc-crm-figure__number">{formatCount(total)}</span>
        <span className="lc-crm-figure__unit">件</span>
      </p>
      {rows.length === 0 ? (
        <p className="lc-crm-empty-line">未対応の会話はありません。</p>
      ) : (
        <ul className="lc-crm-list" role="list" aria-label="未対応の会話（新しい順に3件）">
          {rows.map((row) => (
            <li key={row.friendId}>
              <Link href={`/admin/chats?friend=${encodeURIComponent(row.friendId)}` as Href} className="lc-crm-list__link">
                <FriendAvatar name={row.displayName} pictureUrl={row.pictureUrl} size="sm" />
                <span className="lc-crm-list__main">
                  <span className="lc-crm-list__title">{displayNameOf(row.displayName)}</span>
                  <span className="lc-crm-list__text">{messagePreview(row.lastIncomingType, row.lastIncomingContent)}</span>
                </span>
                <time className="lc-crm-list__time" dateTime={isoTime(row.lastIncomingAt)}>
                  {formatRelative(row.lastIncomingAt)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LineFigures({ line }: { line: Promise<LineResult> }) {
  const result = use(line);
  if (!result.ok || !result.health) {
    return (
      <div className="lc-crm-stat-row lc-crm-stat-row--note" role="status">
        <dt>LINE の集計</dt>
        <dd>LINE から読み込めませんでした。チャネルのトークンを確かめてください。</dd>
      </div>
    );
  }
  const { insight, quota, quotaAlert } = result.health;
  return (
    <>
      <div className="lc-crm-stat-row">
        <dt>ブロック（前日比）</dt>
        <dd>
          {insight.status === 'ready' ? (
            <>
              {formatCount(insight.blocks)} 人<span className="lc-crm-stat-row__sub">（前日比 {formatDelta(insight.blocksDelta)}）</span>
            </>
          ) : insight.status === 'unready' ? (
            'LINE の集計待ち'
          ) : (
            '取得できませんでした'
          )}
        </dd>
      </div>
      <div className={quotaAlert ? 'lc-crm-stat-row lc-crm-stat-row--alert' : 'lc-crm-stat-row'}>
        <dt>配信クォータ 残り</dt>
        <dd>
          {quota.limit === null
            ? quota.type === 'none'
              ? '上限なし'
              : '取得できませんでした'
            : `${formatCount(quota.remaining)} / ${formatCount(quota.limit)} 通`}
          {quotaAlert && <span className="lc-crm-stat-row__flag">要確認：全員への配信1回分に足りません</span>}
        </dd>
      </div>
    </>
  );
}

function FriendsCard({ summary, line, lineRequested }: { summary: Summary; line: Props['line']; lineRequested: boolean }) {
  const { count, addedToday, addedThisWeek } = summary.friends;
  return (
    <Card
      title="友だち"
      actions={
        <Link href={'/admin/friends' as Href} className="lc-crm-more">
          一覧へ
        </Link>
      }
    >
      <p className="lc-crm-figure">
        <span className="lc-crm-figure__number">{formatCount(count)}</span>
        <span className="lc-crm-figure__unit">人</span>
      </p>
      <dl className="lc-crm-stats">
        <div className="lc-crm-stat-row">
          <dt>今日の追加</dt>
          <dd>{formatCount(addedToday)} 人</dd>
        </div>
        <div className="lc-crm-stat-row">
          <dt>今週の追加（直近7日）</dt>
          <dd>{formatCount(addedThisWeek)} 人</dd>
        </div>
        {line ? (
          <Suspense
            fallback={
              <div className="lc-crm-stat-row">
                <dt>LINE の集計</dt>
                <dd>
                  <LoadingState label="LINE から読み込み中" />
                </dd>
              </div>
            }
          >
            <LineFigures line={line as unknown as Promise<LineResult>} />
          </Suspense>
        ) : null}
      </dl>
      {!lineRequested && (
        <div className="lc-stack lc-stack--sm">
          <p className="lc-crm-empty-line">ブロック数（前日比）と配信クォータの残りは、LINE から読み込みます。</p>
          <div>
            <LinkButton href={'/admin?line=1' as Href} variant="secondary" size="sm" icon="refresh">
              LINE の集計を読み込む
            </LinkButton>
          </div>
        </div>
      )}
    </Card>
  );
}

function BroadcastsCard({ summary }: { summary: Summary }) {
  return (
    <Card
      title="配信"
      actions={
        <Link href={'/admin/broadcasts' as Href} className="lc-crm-more">
          配信を管理
        </Link>
      }
    >
      {summary.broadcasts.length === 0 ? (
        <div className="lc-stack lc-stack--sm">
          <p className="lc-crm-empty-line">予約中・送信中の配信はありません。</p>
          <div>
            <LinkButton href={'/admin/broadcasts' as Href} variant="secondary" size="sm" icon="plus">
              新規配信
            </LinkButton>
          </div>
        </div>
      ) : (
        <ul className="lc-crm-list" role="list" aria-label="予約中・送信中の一斉配信（予約日時の早い順に5件まで）">
          {summary.broadcasts.map((b) => {
            const status = broadcastStatus[b.status] ?? { label: b.status, tone: 'neutral' as const };
            return (
              <li key={b.id} className="lc-crm-list__item">
                <span className="lc-crm-list__main">
                  <span className="lc-crm-list__title">{b.title}</span>
                  <span className="lc-crm-list__text">
                    {b.status === 'sending' ? '送信中' : b.scheduledAt ? `${formatDateTime(b.scheduledAt)} に予約` : '日時未定'}
                    {' · '}
                    {formatCount(b.totalCount)} 人
                  </span>
                </span>
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export default function HomePage({ account, summary, line, lineRequested }: Props) {
  if (!account || !summary) {
    return (
      <div className="lc-stack">
        <PageHeader title="ホーム" description="LINE アカウントの今日の状態" />
        <EmptyState
          title="LINE アカウントがありません"
          description="有効な LINE アカウントを登録すると、未対応の会話や友だちの増減がここに出ます。"
          action={
            <LinkButton href={'/admin/accounts' as Href} icon="plus">
              LINE アカウントを登録する
            </LinkButton>
          }
        />
      </div>
    );
  }
  return (
    <div className="lc-stack">
      <PageHeader title="ホーム" description={`${account.name} の今日の状態`} />
      {summary.failed.length > 0 && (
        <Notification type="warning" title="一部のデータを取得できませんでした">
          <p>しばらくして再読み込みしてください。</p>
        </Notification>
      )}
      <div className="lc-crm-home">
        <UnansweredCard summary={summary} />
        <FriendsCard summary={summary} line={line} lineRequested={lineRequested} />
        <BroadcastsCard summary={summary} />
      </div>
    </div>
  );
}
