// /admin/events。日時を決めたイベントの一覧。カードから編集と予約の確認へ移る。
import '../../../src/styles/pages/booking.css';
import { Link } from '@void/react';
import type { Href } from 'void/routes';
import { EmptyState, ErrorState, LinkButton, PageHeader, StatusBadge } from '../../../src/ui';
import { NoAccountState, formatJstDateTime, isoOf } from '../../../src/ui/booking';
import { parseIds, type EventListItem } from '../../../src/ui/booking/event-model';
import type { Props } from './index.server';

function EventCard({ event }: { event: EventListItem }) {
  const multi = event.target_type === 'multi-account-dedup';
  const capacity = event.total_capacity == null ? '定員なし' : `${event.total_capacity}名`;
  return (
    <li className="lc-event-card">
      {event.image_url ? <img className="lc-event-card__image" src={event.image_url} alt="" loading="lazy" /> : null}
      <div className="lc-event-card__body">
        <h2 className="lc-event-card__title">
          <Link href={`/admin/events/edit?id=${encodeURIComponent(event.id)}` as Href}>{event.name}</Link>
        </h2>
        <div className="lc-cluster lc-cluster--sm">
          {event.is_published === 1 ? (
            <StatusBadge tone="success">公開中</StatusBadge>
          ) : (
            <StatusBadge>下書き</StatusBadge>
          )}
          {multi && <StatusBadge tone="info" icon="person">横断 {parseIds(event.account_ids).length} アカウント</StatusBadge>}
          {event.pending_count > 0 && <StatusBadge tone="warning">承認待ち {event.pending_count}件</StatusBadge>}
        </div>
        <dl className="lc-event-card__facts">
          <div>
            <dt>次の枠</dt>
            <dd>
              {event.next_slot_starts_at ? (
                <time dateTime={isoOf(event.next_slot_starts_at)}>{formatJstDateTime(event.next_slot_starts_at)}</time>
              ) : (
                '日時未設定'
              )}
            </dd>
          </div>
          <div>
            <dt>予約</dt>
            <dd>
              {event.total_active}件 / {capacity}
            </dd>
          </div>
        </dl>
        <div className="lc-cluster lc-cluster--sm">
          <LinkButton size="sm" variant="secondary" href={`/admin/events/edit?id=${encodeURIComponent(event.id)}` as Href} aria-label={`${event.name}を編集`}>
            編集
          </LinkButton>
          <LinkButton size="sm" variant="tertiary" href={`/admin/events/bookings?id=${encodeURIComponent(event.id)}` as Href} aria-label={`${event.name}の予約を確認`}>
            予約を確認
          </LinkButton>
        </div>
      </div>
    </li>
  );
}

export default function EventsPage({ account, events, loadError }: Props) {
  return (
    <div className="lc-stack">
      <PageHeader
        title="イベント予約"
        description="日時を決めて参加を受け付けるイベントの一覧です。"
        meta={account ? `対象のアカウント: ${account.name}（横断のイベントを含む）` : undefined}
        actions={
          account ? (
            <LinkButton variant="primary" icon="plus" href="/admin/events/new">
              新しいイベント
            </LinkButton>
          ) : undefined
        }
      />
      {!account ? (
        <NoAccountState what="イベント" />
      ) : loadError ? (
        <ErrorState title="イベントを読み込めませんでした" />
      ) : events.length === 0 ? (
        <EmptyState
          title="イベントが作成されていません"
          description="日時と定員を決めて、友だちから参加の予約を受け付けられます。"
          action={
            <LinkButton variant="primary" icon="plus" href="/admin/events/new">
              最初のイベントを作成
            </LinkButton>
          }
        />
      ) : (
        <ul className="lc-event-grid" aria-label="イベント">
          {events.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </ul>
      )}
    </div>
  );
}
