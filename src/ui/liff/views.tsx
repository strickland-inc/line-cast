// LIFF の画面に共通の見た目（読み込み中、エラー、友だち追加、完了）。
// どの状態でも <main> の中に <h1> を 1 つ置く。LINE アプリの中のスマートフォンで読むので、
// 幅 375px を基準にし、押す部品は 44px 以上（--lc-size-target）にする。
import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, LoadingState, VisuallyHidden } from '../index';
import type { LiffProfile } from './sdk';

export interface LiffMainProps {
  children: ReactNode;
  /** 予約やウェビナーなど、カードより広く使う画面 */
  wide?: boolean;
}

export function LiffMain({ children, wide }: LiffMainProps) {
  return (
    <main id="main" className={wide ? 'lc-liff lc-liff--wide' : 'lc-liff'}>
      {children}
    </main>
  );
}

export function LiffLoadingView({ label = '読み込み中' }: { label?: string }) {
  return (
    <LiffMain>
      <div className="lc-liff-card">
        <h1>
          <VisuallyHidden>{label}</VisuallyHidden>
        </h1>
        <LoadingState label={label} />
      </div>
    </LiffMain>
  );
}

export interface LiffErrorViewProps {
  title?: string;
  message: string;
  /** 「やり直す」など */
  action?: ReactNode;
}

/** 起動や読み込みの失敗。role="alert" ですぐ読み上げる。色だけでなくアイコンと「エラー：」で伝える */
export function LiffErrorView({ title = 'エラーが発生しました', message, action }: LiffErrorViewProps) {
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center" role="alert">
        <Icon name="error" size={40} className="lc-liff-card__icon lc-liff-card__icon--error" />
        <h1 className="lc-liff-card__title">
          <VisuallyHidden>エラー：</VisuallyHidden>
          {title}
        </h1>
        <p className="lc-liff-card__text">{message}</p>
        {action && <div className="lc-liff-card__actions">{action}</div>}
      </div>
    </LiffMain>
  );
}

/** LINE のアイコンと表示名。アイコンは飾りなので alt を空にする（名前は文字で並べる） */
export function ProfileLine({ profile }: { profile: Pick<LiffProfile, 'displayName' | 'pictureUrl'> }) {
  return (
    <div className="lc-liff-profile">
      {profile.pictureUrl && <img className="lc-liff-profile__avatar" src={profile.pictureUrl} alt="" width={48} height={48} />}
      <p className="lc-liff-profile__name">{profile.displayName} さん</p>
    </div>
  );
}

export interface FriendAddViewProps {
  profile: Pick<LiffProfile, 'displayName' | 'pictureUrl'>;
  /** `https://line.me/R/ti/p/<basicId>`。basicId が取れなかったときは null */
  addUrl: string | null;
}

/** 友だちでない人に出す。追加して戻ってくると、呼び出し元が visibilitychange で先へ進める */
export function FriendAddView({ profile, addUrl }: FriendAddViewProps) {
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center">
        <h1 className="lc-liff-card__title">友だち追加のお願い</h1>
        <ProfileLine profile={profile} />
        <p className="lc-liff-card__text">まずは友だち追加をお願いします</p>
        {addUrl ? (
          <a className="lc-button lc-button--primary lc-button--lg lc-button--full lc-liff-add" href={addUrl} aria-describedby="liff-add-note">
            <span className="lc-button__label">友だち追加して始める</span>
          </a>
        ) : (
          <p className="lc-liff-card__text" role="status">
            友だち追加の案内を読み込めませんでした。LINE のトーク画面から公式アカウントを追加してください。
          </p>
        )}
        <p className="lc-liff-card__note" id="liff-add-note">
          追加後、この画面に戻ってきてください
        </p>
      </div>
    </LiffMain>
  );
}

export interface CompletionViewProps {
  profile: Pick<LiffProfile, 'displayName' | 'pictureUrl'>;
  /** 前にこの端末で登録していた（localStorage に lh_uuid があった） */
  recovery: boolean;
  /** 流入の ref。小さく表示する */
  refCode?: string | null;
  /** 2 秒後に移るトークの URL。待たずに移れるよう、リンクも出す（自動で移るだけだと読み切る前に変わる。WCAG 2.2.1） */
  talkHref?: string | null;
  /** 友だち追加の画面から替わったとき、見出しへフォーカスを移す（押したボタンが消えるため） */
  focusTitle?: boolean;
}

export function CompletionView({ profile, recovery, refCode, talkHref, focusTitle }: CompletionViewProps) {
  const titleRef = useFocusOnMount<HTMLHeadingElement>(Boolean(focusTitle));
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center">
        <Icon name={recovery ? 'refresh' : 'success'} size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title" ref={titleRef} tabIndex={-1}>
          {recovery ? 'おかえりなさい' : '登録完了'}
        </h1>
        <ProfileLine profile={profile} />
        <p className="lc-liff-card__text">
          {recovery ? '以前のアカウント情報を引き継ぎました。' : 'ありがとうございます。これからお役立ち情報をお届けします。'}
          <br />
          このページは閉じて大丈夫です。
        </p>
        {talkHref && (
          <div className="lc-liff-card__actions">
            <p className="lc-liff-card__note">まもなくトーク画面に移ります</p>
            <a className="lc-button lc-button--secondary lc-button--lg lc-button--full" href={talkHref}>
              <span className="lc-button__label">トーク画面を開く</span>
            </a>
          </div>
        )}
        {refCode && (
          <p className="lc-liff-ref">
            <VisuallyHidden>流入元：</VisuallyHidden>
            {refCode}
          </p>
        )}
      </div>
    </LiffMain>
  );
}

/** 画面が替わったときに見出しへフォーカスを移す。最初の表示では移さない（when が false） */
export function useFocusOnMount<T extends HTMLElement>(when: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (when) ref.current?.focus();
  }, [when]);
  return ref;
}
