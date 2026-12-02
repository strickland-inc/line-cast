import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, LoadingState, VisuallyHidden } from '../index';
import type { LiffProfile } from './sdk';

export interface LiffMainProps {
  children: ReactNode;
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
  action?: ReactNode;
}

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
  addUrl: string | null;
}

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
  recovery: boolean;
  refCode?: string | null;
  talkHref?: string | null;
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

export function useFocusOnMount<T extends HTMLElement>(when: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (when) ref.current?.focus();
  }, [when]);
  return ref;
}
