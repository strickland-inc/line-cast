import { useEffect, useState } from 'react';
import { Button, Icon, Notification, StatusBadge } from '../../index';
import type { LiffPageContext } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain } from '../views';
import { formatDateOnly, formatDateTime, formatTimeOnly, getEvent, getSlots, listMine, loadErrorMessage } from './api';
import { ScreenTitle } from './ScreenTitle';
import type { EventDetail, EventSlot } from './types';

export interface EventDetailScreenProps {
  ctx: LiffPageContext;
  eventId: string;
  focusTitle: boolean;
  onPickSlot: (slot: EventSlot, event: EventDetail) => void;
  onGoHistory: () => void;
}

type Loaded = { event: EventDetail; slots: EventSlot[]; activeCount: number };
type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: Loaded };

/** このイベントの有効な予約の数。予約上限の判定に使う。取れなくても詳細は出す */
async function countMyActive(ctx: LiffPageContext, eventId: string): Promise<number> {
  try {
    const [upcoming, past] = await Promise.all([listMine(ctx, 'upcoming'), listMine(ctx, 'past')]);
    return [...upcoming, ...past].filter((b) => b.event_id === eventId && (b.status === 'requested' || b.status === 'confirmed')).length;
  } catch {
    return 0;
  }
}

export function EventDetailScreen({ ctx, eventId, focusTitle, onPickSlot, onGoHistory }: EventDetailScreenProps) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ kind: 'loading' });
    (async () => {
      const [event, slots] = await Promise.all([getEvent(ctx, eventId), getSlots(ctx, eventId)]);
      const activeCount = await countMyActive(ctx, event.id);
      if (active) setState({ kind: 'ready', data: { event, slots, activeCount } });
    })().catch((err: unknown) => {
      if (active) setState({ kind: 'error', message: loadErrorMessage(err) });
    });
    return () => {
      active = false;
    };
  }, [ctx, eventId, attempt]);

  if (state.kind === 'loading') return <LiffLoadingView label="イベントを読み込み中" />;
  if (state.kind === 'error') {
    return (
      <LiffErrorView
        title="イベントを開けません"
        message={state.message}
        action={
          <Button variant="secondary" icon="refresh" onClick={() => setAttempt((n) => n + 1)}>
            もう一度読み込む
          </Button>
        }
      />
    );
  }

  const { event, slots, activeCount } = state.data;
  const max = event.max_bookings_per_friend;
  const existing = event.my_existing_booking;
  // 上限が 1 件のときは、予約済みなら枠を選ばせない。2 件以上や上限なしは、予約済みを示しつつ選べる
  const alreadyBooked = Boolean(existing) && max === 1;
  const overLimit = max != null && activeCount >= max;

  return (
    <LiffMain>
      {event.image_url && <img className="lc-event-hero" src={event.image_url} alt="" />}
      <header className="lc-liff-header">
        <ScreenTitle focus={focusTitle}>{event.name}</ScreenTitle>
      </header>

      <section className="lc-liff-section" aria-label="イベントの概要">
        {event.venue_name && (
          <dl className="lc-liff-dl">
            <div>
              <dt>会場</dt>
              <dd>{event.venue_name}</dd>
            </div>
          </dl>
        )}
        {event.venue_url && (
          <a className="lc-event-link" href={event.venue_url} target="_blank" rel="noopener noreferrer">
            {event.venue_url}
            <span className="lc-visually-hidden">（新しいタブで開く）</span>
          </a>
        )}
        {max != null && (
          <p>
            <StatusBadge tone="neutral">
              あなたの予約 {activeCount} / {max}
            </StatusBadge>
          </p>
        )}
        {existing && !alreadyBooked && (
          <p className="lc-event-line">
            <Icon name="success" size={20} />
            <span>{formatDateTime(existing.slot_starts_at)} の予約済みです</span>
          </p>
        )}
        {event.description && <p className={event.description_centered === 1 ? 'lc-event-description lc-event-description--center' : 'lc-event-description'}>{event.description}</p>}
      </section>

      {alreadyBooked && existing ? (
        <Notification
          type="success"
          title="予約済みです"
          actions={
            <Button variant="secondary" onClick={onGoHistory}>
              予約履歴を見る
            </Button>
          }
        >
          {formatDateTime(existing.slot_starts_at)}
        </Notification>
      ) : (
        <section className="lc-liff-section" aria-labelledby="event-slots">
          <h2 id="event-slots" className="lc-liff-section__title">
            日時を選択
          </h2>
          {overLimit && (
            <Notification type="warning" headingLevel={3} title="予約上限に達しています">
              このイベントへの予約上限（{max}）に達しているため、新しく予約できません。
            </Notification>
          )}
          {slots.length === 0 ? (
            <p className="lc-liff-empty">現在予約可能な枠はありません。</p>
          ) : (
            <ul className="lc-event-slots" role="list">
              {slots.map((slot) => {
                const full = slot.remaining != null && slot.remaining <= 0;
                return (
                  <li key={slot.id}>
                    <button type="button" className="lc-event-slot" disabled={full || overLimit} onClick={() => onPickSlot(slot, event)}>
                      <span className="lc-event-slot__when">
                        <span className="lc-event-slot__date">{formatDateOnly(slot.starts_at)}</span>
                        <span className="lc-event-slot__time">
                          {formatTimeOnly(slot.starts_at)} 〜 {formatTimeOnly(slot.ends_at)}
                        </span>
                      </span>
                      <span className="lc-event-slot__left">{full ? '満員' : slot.capacity == null ? '定員なし' : `残り ${slot.remaining}`}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {!alreadyBooked && (
        <Button variant="tertiary" onClick={onGoHistory}>
          予約履歴を見る
        </Button>
      )}
    </LiffMain>
  );
}
