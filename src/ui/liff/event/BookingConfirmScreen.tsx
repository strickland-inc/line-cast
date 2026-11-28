import { useState } from 'react';
import { Button, Notification, Textarea } from '../../index';
import type { LiffPageContext } from '../session';
import { LiffMain } from '../views';
import { bookingErrorMessage, createBooking, formatDateTime } from './api';
import { ScreenTitle } from './ScreenTitle';
import type { EventDetail, EventSlot } from './types';

export interface BookingConfirmScreenProps {
  ctx: LiffPageContext;
  event: EventDetail;
  slot: EventSlot;
  onBack: () => void;
  onDone: (status: string) => void;
}

const NOTE_MAX = 5000;

export function BookingConfirmScreen({ ctx, event, slot, onBack, onDone }: BookingConfirmScreenProps) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 同じ画面での再送は同じキーにして、通信が切れて押し直しても予約が二重にならないようにする
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await createBooking(ctx, { eventId: event.id, slotId: slot.id, note, idempotencyKey });
      onDone(res.status);
    } catch (err) {
      setError(bookingErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <LiffMain>
      <Button variant="tertiary" icon="chevron-left" onClick={onBack} disabled={submitting}>
        戻る
      </Button>
      <header className="lc-liff-header">
        <ScreenTitle focus>予約内容の確認</ScreenTitle>
        <p className="lc-liff-header__lead">最後にご確認ください</p>
      </header>

      <section className="lc-liff-section" aria-label="予約内容">
        <dl className="lc-liff-dl">
          <div>
            <dt>イベント</dt>
            <dd>{event.name}</dd>
          </div>
          <div>
            <dt>日時</dt>
            <dd>{formatDateTime(slot.starts_at)}</dd>
          </div>
          {event.venue_name && (
            <div>
              <dt>会場</dt>
              <dd>{event.venue_name}</dd>
            </div>
          )}
        </dl>
      </section>

      {event.requires_approval === 1 && (
        <Notification type="info" title="このイベントは承認制です">
          受付後、運営が承認するまでお待ちください。
        </Notification>
      )}

      <section className="lc-liff-section" aria-label="備考の入力">
        <Textarea
          label="備考"
          hint={`任意。質問や伝えたいことがあれば。${note.length} / ${NOTE_MAX} 字`}
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </section>

      {error && (
        <Notification type="error" title="予約できませんでした">
          {error}
        </Notification>
      )}

      <Button size="lg" fullWidth loading={submitting} loadingText="送信中" onClick={submit}>
        予約をリクエスト
      </Button>
    </LiffMain>
  );
}
