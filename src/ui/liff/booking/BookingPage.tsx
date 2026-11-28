// `?page=book`（`/book` からも来る）。Google カレンダー予約の旧版。
// 日付を選ぶ → `GET /api/integrations/google-calendar/slots` → 枠を選ぶ → 確認 →
// `POST /api/integrations/google-calendar/book` → 完了（LINE アプリの中なら「閉じる」で closeWindow）。
// この2つの API は公開されておらず、認証の無いこの画面からは 401 になる。
import { useEffect, useRef, useState } from 'react';
import { Button, Icon, LoadingState, Notification, VisuallyHidden } from '../../index';
import { apiCall, getSavedUuid, linkUser, requestJson } from '../api';
import type { LiffProfile } from '../sdk';
import { errorMessage, type LiffSession } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain, useFocusOnMount } from '../views';
import { buildMonth, formatDateJa, formatTime, type Slot } from './calendar';

export interface BookingPageProps {
  session: LiffSession;
}

type SlotsState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; slots: Slot[] } | { kind: 'error' };

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const WEEKDAY_NAMES = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];

export default function BookingPage({ session }: BookingPageProps) {
  const [profile, setProfile] = useState<LiffProfile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [friendId, setFriendId] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<SlotsState>({ kind: 'idle' });
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [booked, setBooked] = useState<{ date: string; slot: Slot } | null>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  // 日付を続けて選んだとき、前の日付の遅れた応答で枠を上書きしない（別の日に予約が入るのを防ぐ）
  const slotsRequest = useRef(0);

  useEffect(() => {
    let active = true;
    const { liff } = session;
    (async () => {
      const p = await liff.getProfile();
      if (!active) return;
      setProfile(p);
      // 予約の friendId には lh_uuid（users.id）を入れる
      const saved = getSavedUuid();
      setFriendId(saved);
      const idToken = liff.getIDToken();
      if (idToken) {
        void linkUser({ idToken, displayName: p.displayName, existingUuid: saved }).then((userId) => {
          if (userId && active) setFriendId(userId);
        });
      }
    })().catch(() => {
      // プロフィールが取れなければ先へ進めない（名前の無い予約を作らない）
      if (active) setProfileError(true);
    });
    return () => {
      active = false;
    };
  }, [session]);

  const loadSlots = async (date: string) => {
    const request = ++slotsRequest.current;
    setSlots({ kind: 'loading' });
    let next: SlotsState;
    try {
      const params = new URLSearchParams({ date });
      if (session.calendarConnectionId) params.set('connectionId', session.calendarConnectionId);
      const data = await requestJson<Slot[]>(`/api/integrations/google-calendar/slots?${params}`);
      next = { kind: 'ready', slots: Array.isArray(data) ? data : [] };
    } catch {
      next = { kind: 'error' };
    }
    if (request === slotsRequest.current) setSlots(next);
  };

  const pickDate = (date: string) => {
    setSelectedDate(date);
    setSelectedSlot(null);
    setSubmitError(null);
    void loadSlots(date);
  };

  const pickSlot = (slot: Slot) => {
    setSelectedSlot(slot);
    setSubmitError(null);
    // 確認までスクロールする。フォーカスは移さない（枠を選び直せるように。選んだ枠は確認の欄が読み上げる）
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => confirmRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }), 50);
  };

  const shiftMonth = (delta: number) => {
    setMonth(({ year, month: m }) => {
      const next = new Date(year, m + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
    slotsRequest.current += 1;
    setSelectedDate(null);
    setSelectedSlot(null);
    setSlots({ kind: 'idle' });
  };

  const submit = async () => {
    if (!selectedSlot || !selectedDate || !profile || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const body: Record<string, unknown> = {
        title: `${profile.displayName}様 予約`,
        startAt: selectedSlot.startAt,
        endAt: selectedSlot.endAt,
      };
      if (session.calendarConnectionId) body.connectionId = session.calendarConnectionId;
      if (friendId) body.friendId = friendId;
      const res = await apiCall('/api/integrations/google-calendar/book', { method: 'POST', body: JSON.stringify(body) });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || '予約に失敗しました');
      }
      setBooked({ date: selectedDate, slot: selectedSlot });
    } catch (err) {
      setSubmitError(errorMessage(err, '予約に失敗しました'));
    } finally {
      setSubmitting(false);
    }
  };

  if (profileError) {
    return <LiffErrorView message="LINE のプロフィールを読み込めませんでした。LINE アプリ内で開き直してください。" />;
  }
  if (!profile) return <LiffLoadingView />;
  if (booked) return <BookingDone session={session} date={booked.date} slot={booked.slot} />;

  const days = buildMonth(month.year, month.month, new Date());

  return (
    <LiffMain>
      <header className="lc-liff-header">
        <h1>予約</h1>
        <p className="lc-liff-header__lead">ご希望の日時をお選びください</p>
      </header>

      <section className="lc-liff-section lc-liff-section--calendar" aria-labelledby="book-month">
        <div className="lc-book-month">
          <Button variant="tertiary" icon="chevron-left" onClick={() => shiftMonth(-1)}>
            前の月
          </Button>
          <h2 id="book-month" className="lc-book-month__title" aria-live="polite">
            {month.year}年{month.month + 1}月
          </h2>
          <Button variant="tertiary" iconEnd="chevron-right" onClick={() => shiftMonth(1)}>
            次の月
          </Button>
        </div>
        <table className="lc-book-cal">
          <caption className="lc-visually-hidden">
            {month.year}年{month.month + 1}月の日付。過ぎた日は選べません。
          </caption>
          <thead>
            <tr>
              {WEEKDAYS.map((d, i) => (
                <th key={d} scope="col" abbr={WEEKDAY_NAMES[i]}>
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((week, w) => (
              <tr key={w}>
                {week.map((day, i) =>
                  day ? (
                    <td key={day.key}>
                      <button
                        type="button"
                        className="lc-book-cal__day"
                        disabled={day.past}
                        aria-pressed={selectedDate === day.key}
                        aria-current={day.today ? 'date' : undefined}
                        onClick={() => pickDate(day.key)}
                      >
                        <span aria-hidden="true">{day.day}</span>
                        <VisuallyHidden>
                          {month.month + 1}月{day.day}日（{WEEKDAY_NAMES[day.weekday]}）{day.today ? '、今日' : ''}
                        </VisuallyHidden>
                      </button>
                    </td>
                  ) : (
                    <td key={`blank-${w}-${i}`} />
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {selectedDate && (
        <section className="lc-liff-section" aria-labelledby="book-slots">
          <h2 id="book-slots" className="lc-liff-section__title">
            {formatDateJa(selectedDate)}
          </h2>
          {slots.kind === 'loading' && <LoadingState label="空き状況を確認中" />}
          {slots.kind === 'error' && (
            <Notification
              type="error"
              headingLevel={3}
              title="空き状況を読み込めませんでした"
              actions={
                <Button variant="secondary" icon="refresh" onClick={() => loadSlots(selectedDate)}>
                  もう一度読み込む
                </Button>
              }
            >
              しばらくしてから、もう一度お試しください。
            </Notification>
          )}
          {slots.kind === 'ready' && slots.slots.length === 0 && <p className="lc-liff-empty">この日は予約枠がありません</p>}
          {slots.kind === 'ready' && slots.slots.length > 0 && (
            <ul className="lc-book-slots" role="list">
              {slots.slots.map((slot) => {
                const label = `${formatTime(slot.startAt)} - ${formatTime(slot.endAt)}`;
                const selected = selectedSlot?.startAt === slot.startAt;
                return (
                  <li key={slot.startAt}>
                    <button
                      type="button"
                      className="lc-book-slot"
                      disabled={!slot.available}
                      aria-pressed={slot.available ? selected : undefined}
                      onClick={() => pickSlot(slot)}
                    >
                      {selected && <Icon name="check" size={20} />}
                      <span>{label}</span>
                      {!slot.available && <span className="lc-book-slot__full">満席</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="lc-visually-hidden" role="status">
            {selectedSlot ? `${formatTime(selectedSlot.startAt)} - ${formatTime(selectedSlot.endAt)} を選びました。下の「予約を確定する」で確定します。` : ''}
          </p>
        </section>
      )}

      {selectedDate && selectedSlot && (
        <section className="lc-liff-section lc-liff-confirm" aria-labelledby="book-confirm">
          <h2 id="book-confirm" className="lc-liff-section__title" ref={confirmRef}>
            予約内容の確認
          </h2>
          <dl className="lc-liff-dl">
            <div>
              <dt>日付</dt>
              <dd>{formatDateJa(selectedDate)}</dd>
            </div>
            <div>
              <dt>時間</dt>
              <dd>
                {formatTime(selectedSlot.startAt)} - {formatTime(selectedSlot.endAt)}
              </dd>
            </div>
            <div>
              <dt>お名前</dt>
              <dd>{profile.displayName || '---'}</dd>
            </div>
          </dl>
          {submitError && (
            <Notification type="error" headingLevel={3} title="予約できませんでした">
              {submitError}
            </Notification>
          )}
          <Button size="lg" fullWidth loading={submitting} loadingText="送信中" onClick={submit}>
            予約を確定する
          </Button>
        </section>
      )}
    </LiffMain>
  );
}

function BookingDone({ session, date, slot }: { session: LiffSession; date: string; slot: Slot }) {
  const titleRef = useFocusOnMount<HTMLHeadingElement>(true);
  const close = () => {
    if (session.liff.isInClient()) session.liff.closeWindow();
    else window.close();
  };
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center">
        <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title" ref={titleRef} tabIndex={-1}>
          予約が完了しました
        </h1>
        <dl className="lc-liff-dl">
          <div>
            <dt>日付</dt>
            <dd>{formatDateJa(date)}</dd>
          </div>
          <div>
            <dt>時間</dt>
            <dd>
              {formatTime(slot.startAt)} - {formatTime(slot.endAt)}
            </dd>
          </div>
        </dl>
        <p className="lc-liff-card__text">
          ご予約ありがとうございます。
          <br />
          当日のお越しをお待ちしております。
        </p>
        <div className="lc-liff-card__actions">
          <Button variant="secondary" size="lg" fullWidth onClick={close}>
            閉じる
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}

