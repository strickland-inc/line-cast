// 開催回の選択。予約メニュー（まだ配信前）と、配信中だが今の回を予約していない人の入口を兼ねる。
import { useState } from 'react';
import { Button, Notification, StatusBadge } from '../../index';
import { LiffMain } from '../views';
import { SESSION_PAGE_SIZE, formatSession, nextVisibleCount, visibleSessions } from './helpers';

export interface SessionPickerProps {
  title: string;
  upcoming: number[];
  registeredSessionAt: number | null;
  registering: boolean;
  registerError: boolean;
  onRegister: (sessionStartAt: number) => void;
  /** 配信中に未予約で開いたとき、何分経っているか。null ならメニュー */
  liveElapsedMinutes: number | null;
  nowSeconds: number;
}

export function SessionPicker(props: SessionPickerProps) {
  const { title, upcoming, registeredSessionAt: registered, registering, registerError, onRegister, liveElapsedMinutes, nowSeconds } = props;
  const [count, setCount] = useState(SESSION_PAGE_SIZE);
  const shown = visibleSessions(upcoming, count);
  const gate = liveElapsedMinutes !== null;
  return (
    <LiffMain>
      <header className="lc-liff-header">
        {gate ? <StatusBadge tone="danger" icon="dot">ライブ配信中</StatusBadge> : <p className="lc-liff-header__lead">ライブ配信</p>}
        <h1>{title}</h1>
      </header>
      {gate && (
        <Notification type="warning" title={`いま配信中です（${liveElapsedMinutes}分経過）`} announce="none">
          この回への途中からの参加はできません。次の回の最初からご参加ください。
        </Notification>
      )}
      {registered !== null && (
        <Notification type="success" title="予約済み" announce="auto">
          <p>{formatSession(registered)} の回</p>
          <p>{gate ? '開始 5 分前に LINE でお知らせします。このページは閉じて大丈夫です。' : '開始前に LINE で視聴リンクをお送りします。時間になるとこのページも自動で配信に切り替わります。'}</p>
        </Notification>
      )}
      {registerError && <Notification type="error" title="予約できませんでした">通信の状態を確かめて、もう一度お試しください。</Notification>}
      {upcoming.length > 0 && (
        <section className="lc-liff-section" aria-labelledby="wb-pick">
          <h2 id="wb-pick" className="lc-liff-section__title">
            {registered !== null ? '別の回に変更する' : gate ? '次の回を最初から予約する' : '参加する回を選ぶ'}
          </h2>
          <ul className="lc-wb-sessions">
            {shown.map((t) => (
              <li key={t}>
                <Button
                  variant={registered === t ? 'primary' : 'secondary'}
                  fullWidth
                  icon={registered === t ? 'check' : undefined}
                  disabled={registering}
                  onClick={() => onRegister(t)}
                >
                  {formatSession(t)} の回{!gate && t <= nowSeconds ? '（今すぐ途中参加）' : ''}
                  {registered === t ? '（予約済み）' : ''}
                </Button>
              </li>
            ))}
          </ul>
          {shown.length < upcoming.length && (
            <Button variant="tertiary" fullWidth onClick={() => setCount((c) => nextVisibleCount(c, upcoming.length))}>
              もっと先の時間を見る
            </Button>
          )}
        </section>
      )}
    </LiffMain>
  );
}
