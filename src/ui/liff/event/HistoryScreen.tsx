import { useEffect, useState } from 'react';
import { Button, EmptyState, ErrorState, Icon, LoadingState, Notification, StatusBadge, Tabs } from '../../index';
import type { LiffPageContext } from '../session';
import { LiffMain } from '../views';
import { formatDateTime, listMine } from './api';
import { statusOf } from './bookingStatus';
import { ScreenTitle } from './ScreenTitle';
import type { HistoryTab, MyBooking } from './types';

export interface HistoryScreenProps {
  ctx: LiffPageContext;
  initialTab: HistoryTab;
  notice?: string;
  focusTitle: boolean;
  onOpen: (bookingId: string, tab: HistoryTab) => void;
}

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; items: MyBooking[] };

export function HistoryScreen({ ctx, initialTab, notice, focusTitle, onOpen }: HistoryScreenProps) {
  const [tab, setTab] = useState<HistoryTab>(initialTab);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ kind: 'loading' });
    listMine(ctx, tab).then(
      (items) => active && setState({ kind: 'ready', items }),
      () => active && setState({ kind: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [ctx, tab, attempt]);

  const panel = (id: HistoryTab) => {
    if (id !== tab) return null;
    if (state.kind === 'loading') return <LoadingState label="予約を読み込み中" />;
    if (state.kind === 'error') {
      return (
        <ErrorState
          title="予約を読み込めませんでした"
          description="電波の良い場所で、もう一度お試しください。"
          headingLevel={2}
          action={
            <Button variant="secondary" icon="refresh" onClick={() => setAttempt((n) => n + 1)}>
              もう一度読み込む
            </Button>
          }
        />
      );
    }
    if (state.items.length === 0) {
      return <EmptyState title={id === 'upcoming' ? 'これからの予約はありません' : '過去の予約はありません'} headingLevel={2} />;
    }
    return (
      <ul className="lc-event-list" role="list">
        {state.items.map((b) => {
          const s = statusOf(b.status);
          return (
            <li key={b.id}>
              <button type="button" className="lc-event-item" onClick={() => onOpen(b.id, tab)}>
                {b.event_image_url && <img className="lc-event-item__image" src={b.event_image_url} alt="" />}
                <span className="lc-event-item__body">
                  <span className="lc-event-item__name">{b.event_name}</span>
                  <span>
                    <StatusBadge tone={s.tone}>{s.text}</StatusBadge>
                  </span>
                  <span className="lc-event-item__meta">{formatDateTime(b.slot_starts_at)}</span>
                  {b.venue_name && <span className="lc-event-item__meta">会場：{b.venue_name}</span>}
                </span>
                <Icon name="chevron-right" size={24} />
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <LiffMain>
      <header className="lc-liff-header">
        <ScreenTitle focus={focusTitle}>予約履歴</ScreenTitle>
      </header>
      {notice && (
        <Notification type="success" title={notice} />
      )}
      <Tabs
        label="予約の期間"
        selectedId={tab}
        onSelect={(id) => setTab(id === 'past' ? 'past' : 'upcoming')}
        tabs={[
          { id: 'upcoming', label: 'これから', panel: panel('upcoming') },
          { id: 'past', label: '過去', panel: panel('past') },
        ]}
      />
    </LiffMain>
  );
}
