import { useEffect, useState } from 'react';
import { Button, ConfirmDialog, Notification, StatusBadge } from '../../index';
import type { LiffPageContext } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain } from '../views';
import { cancelErrorMessage, cancelMine, canCancel, formatDateTime, getMine } from './api';
import { statusOf } from './bookingStatus';
import { ScreenTitle } from './ScreenTitle';
import type { MyBooking } from './types';

export interface BookingDetailScreenProps {
  ctx: LiffPageContext;
  bookingId: string;
  /** 履歴へ戻る。キャンセルしたときは知らせの文を渡す */
  onBack: (notice?: string) => void;
}

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; booking: MyBooking };

export function BookingDetailScreen({ ctx, bookingId, onBack }: BookingDetailScreenProps) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setState({ kind: 'loading' });
    getMine(ctx, bookingId).then(
      (booking) => active && setState({ kind: 'ready', booking }),
      () => active && setState({ kind: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [ctx, bookingId, attempt]);

  if (state.kind === 'loading') return <LiffLoadingView label="予約を読み込み中" />;
  if (state.kind === 'error') {
    return (
      <LiffErrorView
        title="予約を開けません"
        message="予約を読み込めませんでした。電波の良い場所で、もう一度お試しください。"
        action={
          <>
            <Button variant="secondary" icon="refresh" onClick={() => setAttempt((n) => n + 1)}>
              もう一度読み込む
            </Button>
            <Button variant="tertiary" onClick={() => onBack()}>
              予約履歴へ戻る
            </Button>
          </>
        }
      />
    );
  }

  const { booking } = state;
  const s = statusOf(booking.status);
  const active = booking.status === 'requested' || booking.status === 'confirmed';
  const cancellable = canCancel(booking);
  const extra = booking.status === 'confirmed' ? booking.confirmation_message_extra?.trim() : '';

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await cancelMine(ctx, booking.id);
      onBack('予約をキャンセルしました');
    } catch (err) {
      setConfirming(false);
      setError(cancelErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <LiffMain>
      <Button variant="tertiary" icon="chevron-left" onClick={() => onBack()}>
        予約履歴へ戻る
      </Button>
      {booking.event_image_url && <img className="lc-event-hero" src={booking.event_image_url} alt="" />}
      <header className="lc-liff-header">
        <ScreenTitle focus>{booking.event_name}</ScreenTitle>
        <p>
          <StatusBadge tone={s.tone}>{s.text}</StatusBadge>
        </p>
      </header>

      <section className="lc-liff-section" aria-label="予約の内容">
        <dl className="lc-liff-dl">
          <div>
            <dt>日時</dt>
            <dd>{formatDateTime(booking.slot_starts_at)}</dd>
          </div>
          {booking.venue_name && (
            <div>
              <dt>会場</dt>
              <dd>{booking.venue_name}</dd>
            </div>
          )}
        </dl>
        {booking.venue_url && (
          <a className="lc-event-link" href={booking.venue_url} target="_blank" rel="noopener noreferrer">
            {booking.venue_url}
            <span className="lc-visually-hidden">（新しいタブで開く）</span>
          </a>
        )}
        {booking.event_description && <p className="lc-event-description">{booking.event_description}</p>}
      </section>

      {extra && (
        <Notification type="info" title="ご予約者向け情報">
          <span className="lc-event-description">{extra}</span>
        </Notification>
      )}

      {error && (
        <Notification type="error" title="キャンセルできませんでした">
          {error}
        </Notification>
      )}

      {cancellable && (
        <Button variant="secondary" size="lg" fullWidth onClick={() => setConfirming(true)}>
          この予約をキャンセルする
        </Button>
      )}
      {active && !cancellable && <p className="lc-liff-card__note">この予約は、キャンセルの受付期間を過ぎているか、画面からのキャンセルを受け付けていません。変更は LINE で運営にご連絡ください。</p>}

      <ConfirmDialog
        open={confirming}
        title="予約をキャンセルしますか"
        confirmLabel="キャンセルする"
        cancelLabel="戻る"
        danger
        pending={busy}
        onConfirm={cancel}
        onCancel={() => !busy && setConfirming(false)}
      >
        「{booking.event_name}」の予約をキャンセルします。この操作は取り消せません。
      </ConfirmDialog>
    </LiffMain>
  );
}
