// フォーム送信のあと、個別相談の枠を選んで確定する（consultation-slots と consultation-book）。
import { useCallback, useEffect, useState } from 'react';
import { Button, LoadingState, Notification } from '../../index';
import { LiffApiError } from '../api';
import { navigateTo } from '../nav';
import type { LiffPageContext } from '../session';
import * as api from './api';
import { consultationErrorMessage, formatConsultationDate, formatSlotDate, groupSlotsByDate, isHttpUrl } from './helpers';
import type { BookedConsultation, ConsultationAvailability, ConsultationSlot } from './types';

export interface ConsultationProps {
  ctx: LiffPageContext;
  slug: string;
  /** フォームの完了メッセージに入っていた URL */
  completionUrl: string | null;
  onClose: () => void;
}

export function Consultation({ ctx, slug, completionUrl, onClose }: ConsultationProps) {
  const [availability, setAvailability] = useState<ConsultationAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | null>(null);
  const [booked, setBooked] = useState<BookedConsultation | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.fetchConsultationSlots(ctx, slug);
      setAvailability(data);
      const existing = data.existingBooking;
      if (existing?.status === 'confirmed' && existing.meetUrl) {
        setBooked({ bookingId: existing.bookingId, status: 'confirmed', startsAt: existing.startsAt, endsAt: '', meetUrl: existing.meetUrl, externalEventId: '', created: false });
      }
    } catch {
      setError('空き枠を読み込めませんでした。');
    } finally {
      setLoading(false);
    }
  }, [ctx, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const book = async (slot: ConsultationSlot) => {
    if (booking) return;
    setBooking(slot.startsAt);
    setError(null);
    try {
      setBooked(await api.bookConsultation(ctx, slug, slot.startsAt));
    } catch (err) {
      const status = err instanceof LiffApiError ? err.status : null;
      setError(consultationErrorMessage(status));
      // 競合のときは最新の空き枠に取り直す。元のエラーは残す
      if (status === 409) {
        try {
          setAvailability(await api.fetchConsultationSlots(ctx, slug));
        } catch {
          // 取れなければ今の枠のまま
        }
      }
    } finally {
      setBooking(null);
    }
  };

  if (booked) {
    return (
      <div className="lc-wb-consult">
        <Notification type="success" title="個別相談が確定しました" headingLevel={3}>
          <p className="lc-wb-consult__date">{formatConsultationDate(booked.startsAt)}</p>
        </Notification>
        {isHttpUrl(booked.meetUrl) && (
          <a className="lc-button lc-button--primary lc-button--md lc-button--full" href={booked.meetUrl} target="_blank" rel="noreferrer">
            <span className="lc-button__label">Google Meet を確認する（新しいタブ）</span>
          </a>
        )}
        <p className="lc-wb-form__note">LINE にも参加リンクを送りました。前日と開始 1 時間前にもお知らせします。</p>
        <Button variant="secondary" fullWidth onClick={onClose}>ライブに戻る</Button>
      </div>
    );
  }
  if (loading) return <LoadingState label="回答を受け付けました。空き枠を確認しています" />;

  if (availability?.calendarReady) {
    const groups = groupSlotsByDate(availability.slots);
    return (
      <div className="lc-wb-consult">
        <p>空いている枠だけを表示しています。選ぶと Google Meet まで自動で作られます。</p>
        {groups.length === 0 ? (
          <p className="lc-wb-consult__empty">現在、選べる枠がありません。</p>
        ) : (
          groups.map(([date, slots]) => (
            <section key={date} aria-label={formatSlotDate(date)}>
              <h3 className="lc-wb-consult__day">{formatSlotDate(date)}</h3>
              <ul className="lc-wb-slots">
                {slots.map((slot) => (
                  <li key={slot.startsAt}>
                    <Button variant="secondary" fullWidth disabled={booking !== null && booking !== slot.startsAt} loading={booking === slot.startsAt} loadingText="確定中" onClick={() => void book(slot)}>
                      {slot.start}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
        {error && <Notification type="error" title={error} headingLevel={3} />}
      </div>
    );
  }

  const fallback = availability?.fallbackUrl || completionUrl;
  return (
    <div className="lc-wb-consult">
      <Notification type="success" title="回答を受け付けました" headingLevel={3}>
        {fallback ? '予約カレンダーから相談の日時を選んでください。' : 'ご回答ありがとうございました。'}
      </Notification>
      {error && (
        <Notification type="error" title={error} headingLevel={3} actions={<Button variant="secondary" onClick={() => void load()}>もう一度読み込む</Button>} />
      )}
      {fallback && <Button fullWidth onClick={() => navigateTo(fallback)}>予約カレンダーを開く</Button>}
      <Button variant="secondary" fullWidth onClick={onClose}>あとで予約する</Button>
    </div>
  );
}
