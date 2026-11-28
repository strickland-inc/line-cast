// `?page=event&id=<eventId>`（詳細、日時の選択、予約）と `?page=event-me`（予約履歴、キャンセル）。
// 友だちの確認（FriendGate）が済んだあとに描かれる。画面の切り替えは URL を変えず、この中の状態で行う。
import { useState } from 'react';
import '../../../styles/pages/liff/event.css';
import type { LiffPageContext } from '../session';
import { BookingConfirmScreen } from './BookingConfirmScreen';
import { BookingDetailScreen } from './BookingDetailScreen';
import { BookingDoneScreen } from './BookingDoneScreen';
import { EventDetailScreen } from './EventDetailScreen';
import { HistoryScreen } from './HistoryScreen';
import type { EventDetail, EventSlot, HistoryTab } from './types';

export type EventInitial = { kind: 'detail'; eventId: string } | { kind: 'history' };

export interface EventBookingProps {
  ctx: LiffPageContext;
  initial: EventInitial;
}

type Screen =
  | { kind: 'detail'; eventId: string }
  | { kind: 'confirm'; event: EventDetail; slot: EventSlot }
  | { kind: 'done'; status: string }
  | { kind: 'history'; tab: HistoryTab; notice?: string }
  | { kind: 'booking'; bookingId: string; fromTab: HistoryTab };

export default function EventBooking({ ctx, initial }: EventBookingProps) {
  const [screen, setScreen] = useState<Screen>(initial.kind === 'detail' ? initial : { kind: 'history', tab: 'upcoming' });
  // 最初の表示ではフォーカスを動かさない。画面を切り替えたときだけ、新しい見出しへ移す
  const [navigated, setNavigated] = useState(false);
  const go = (next: Screen) => {
    setNavigated(true);
    setScreen(next);
  };
  const history = (tab: HistoryTab = 'upcoming', notice?: string) => go({ kind: 'history', tab, notice });

  switch (screen.kind) {
    case 'detail':
      return <EventDetailScreen ctx={ctx} eventId={screen.eventId} focusTitle={navigated} onPickSlot={(slot, event) => go({ kind: 'confirm', event, slot })} onGoHistory={() => history()} />;
    case 'confirm':
      return <BookingConfirmScreen ctx={ctx} event={screen.event} slot={screen.slot} onBack={() => go({ kind: 'detail', eventId: screen.event.id })} onDone={(status) => go({ kind: 'done', status })} />;
    case 'done':
      return <BookingDoneScreen status={screen.status} onGoHistory={() => history()} />;
    case 'history':
      return <HistoryScreen ctx={ctx} initialTab={screen.tab} notice={screen.notice} focusTitle={navigated} onOpen={(bookingId, fromTab) => go({ kind: 'booking', bookingId, fromTab })} />;
    case 'booking':
      return <BookingDetailScreen ctx={ctx} bookingId={screen.bookingId} onBack={(notice) => history(screen.fromTab, notice)} />;
  }
}
