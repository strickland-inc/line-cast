// 回答のあとの個別相談の予約。フォームに `consultationWebinarSlug` があるときだけ。
//   GET  /api/liff/webinars/:slug/consultation-slots   空き枠
//   POST /api/liff/webinars/:slug/consultation-book    {startsAt}。409 は枠が埋まったので空き枠を読み直す
// この 2 本は失敗の形が `{ ok:false, error }`（success ではない）。
import { useCallback, useEffect, useState } from 'react';
import { Button, Icon, LoadingState, Notification, VisuallyHidden } from '../../index';
import { apiCall, bearer } from '../api';
import type { LiffSession } from '../session';
import { LiffMain } from '../views';
import { closeFormWindow } from './close';
import { consultationDateLabel, consultationDateTime, safeHttpsUrl } from './logic';

interface ConsultationSlot {
  date: string;
  start: string;
  end: string;
  startsAt: string;
}

interface ConsultationAvailability {
  calendarReady: boolean;
  fallbackUrl: string | null;
  menu: { id: string; name: string; durationMinutes: number };
  staff: { id: string; name: string };
  slots: ConsultationSlot[];
  existingBooking: { bookingId: string; status: string; startsAt: string; meetUrl: string | null } | null;
}

interface BookedConsultation {
  bookingId: string;
  status: 'confirmed';
  startsAt: string;
  endsAt: string;
  meetUrl: string;
  externalEventId: string;
  created: boolean;
}

interface ConsultationReply<T> {
  ok?: boolean;
  data?: T;
  error?: string;
}

class ConsultationCallError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function consultationCall<T>(session: LiffSession, path: string, init: RequestInit = {}): Promise<T> {
  const idToken = session.liff.getIDToken();
  const res = await apiCall(path, { ...init, headers: idToken ? bearer(idToken) : {} });
  const json = (await res.json().catch(() => ({}))) as ConsultationReply<T>;
  if (!res.ok || !json.ok || !json.data) throw new ConsultationCallError(res.status, json.error || 'request_failed');
  return json.data;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'slots'; availability: ConsultationAvailability }
  | { kind: 'fallback'; message: string; fallbackUrl: string | null }
  | { kind: 'confirmed'; startsAt: string; meetUrl: string | null };

export interface ConsultationProps {
  session: LiffSession;
  slug: string;
}

export function Consultation({ session, slug }: ConsultationProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    window.scrollTo(0, 0);
    try {
      const availability = await consultationCall<ConsultationAvailability>(session, `/api/liff/webinars/${encodeURIComponent(slug)}/consultation-slots`);
      const existing = availability.existingBooking;
      if (existing?.status === 'confirmed' && existing.meetUrl) {
        setPhase({ kind: 'confirmed', startsAt: existing.startsAt, meetUrl: existing.meetUrl });
      } else if (!availability.calendarReady) {
        setPhase({
          kind: 'fallback',
          message: '空き枠を自動取得できませんでした。予約カレンダーから日時を選んでください。',
          fallbackUrl: availability.fallbackUrl,
        });
      } else {
        setPhase({ kind: 'slots', availability });
      }
    } catch {
      setPhase({ kind: 'fallback', message: '空き枠を読み込めませんでした。通信環境を確認して、もう一度お試しください。', fallbackUrl: null });
    }
  }, [session, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  if (phase.kind === 'loading') {
    return (
      <LiffMain>
        <div className="lc-liff-card lc-liff-card--center">
          <h1 className="lc-liff-card__title">回答を受け付けました</h1>
          <LoadingState label="実際の空き枠を確認しています" />
        </div>
      </LiffMain>
    );
  }
  if (phase.kind === 'confirmed') return <Confirmed session={session} startsAt={phase.startsAt} meetUrl={phase.meetUrl} />;
  if (phase.kind === 'fallback') return <Fallback session={session} message={phase.message} fallbackUrl={phase.fallbackUrl} onRetry={load} />;
  return <SlotPicker session={session} slug={slug} availability={phase.availability} onReload={load} onBooked={(b) => setPhase({ kind: 'confirmed', startsAt: b.startsAt, meetUrl: b.meetUrl })} />;
}

function Confirmed({ session, startsAt, meetUrl }: { session: LiffSession; startsAt: string; meetUrl: string | null }) {
  const url = safeHttpsUrl(meetUrl);
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center" role="status">
        <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title">個別相談が確定しました</h1>
        <p className="lc-consult__time">{consultationDateTime(startsAt)}</p>
        {url && (
          <a className="lc-button lc-button--primary lc-button--lg lc-button--full" href={url} target="_blank" rel="noreferrer">
            <span className="lc-button__label">Google Meet を確認する</span>
            <Icon name="external" size={20} className="lc-button__icon" />
            <VisuallyHidden>（新しいタブで開く）</VisuallyHidden>
          </a>
        )}
        <p className="lc-liff-card__note">LINE にも参加リンクを送りました。前日と開始 1 時間前にもお知らせします。</p>
        <div className="lc-liff-card__actions">
          <Button variant="secondary" size="lg" fullWidth onClick={() => closeFormWindow(session.liff)}>
            閉じる
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}

function Fallback({ session, message, fallbackUrl, onRetry }: { session: LiffSession; message: string; fallbackUrl: string | null; onRetry: () => void }) {
  const url = safeHttpsUrl(fallbackUrl);
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center">
        <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title">回答を受け付けました</h1>
        <p className="lc-liff-card__text" role="status">
          {message}
        </p>
        <div className="lc-liff-card__actions">
          {url ? (
            <a className="lc-button lc-button--primary lc-button--lg lc-button--full" href={url}>
              <span className="lc-button__label">予約カレンダーを開く</span>
            </a>
          ) : (
            <Button size="lg" fullWidth icon="refresh" onClick={onRetry}>
              空き枠を再読み込み
            </Button>
          )}
          <Button variant="tertiary" size="lg" fullWidth onClick={() => closeFormWindow(session.liff)}>
            あとで予約する
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}

interface SlotPickerProps {
  session: LiffSession;
  slug: string;
  availability: ConsultationAvailability;
  onReload: () => void;
  onBooked: (booking: BookedConsultation) => void;
}

function SlotPicker({ session, slug, availability, onReload, onBooked }: SlotPickerProps) {
  const [booking, setBooking] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const groups = new Map<string, ConsultationSlot[]>();
  for (const slot of availability.slots) groups.set(slot.date, [...(groups.get(slot.date) ?? []), slot]);

  const book = async (startsAt: string) => {
    if (booking) return;
    setBooking(startsAt);
    setFailed(false);
    try {
      const booked = await consultationCall<BookedConsultation>(session, `/api/liff/webinars/${encodeURIComponent(slug)}/consultation-book`, {
        method: 'POST',
        body: JSON.stringify({ startsAt }),
      });
      onBooked(booked);
    } catch (err) {
      // 枠が先に埋まったときは、空き枠を読み直して選び直させる
      if (err instanceof ConsultationCallError && err.status === 409) {
        onReload();
        return;
      }
      setBooking(null);
      setFailed(true);
    }
  };

  return (
    <LiffMain>
      <header className="lc-liff-header">
        <h1>回答を受け付けました</h1>
        <p className="lc-liff-header__lead">このまま相談日時を確定できます。空いている 15 分枠だけを表示しています。選ぶと Google Meet まで自動で発行されます。</p>
      </header>
      {groups.size === 0 && <p className="lc-liff-empty">現在、選べる枠がありません。</p>}
      {[...groups].map(([date, slots]) => (
        <section key={date} className="lc-liff-section" aria-labelledby={`consult-${date}`}>
          <h2 id={`consult-${date}`} className="lc-liff-section__title">
            {consultationDateLabel(date)}
          </h2>
          <ul className="lc-consult__grid" role="list">
            {slots.map((slot) => (
              <li key={slot.startsAt}>
                <button type="button" className="lc-book-slot" disabled={booking !== null} aria-busy={booking === slot.startsAt || undefined} onClick={() => book(slot.startsAt)}>
                  <VisuallyHidden>{consultationDateLabel(date)} </VisuallyHidden>
                  {booking === slot.startsAt ? '確定中' : slot.start}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {failed && (
        <Notification type="error" headingLevel={2} title="日程を確定できませんでした">
          もう一度お試しください。
        </Notification>
      )}
      <Button variant="tertiary" size="lg" fullWidth onClick={() => closeFormWindow(session.liff)}>
        あとで予約する
      </Button>
    </LiffMain>
  );
}
