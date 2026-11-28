// 友だち追加の流れと、
// 友だちでないと使えない画面の前に置く関門。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getSavedUuid, linkUser, orUndefined, sendFormLink, trackAffiliateClick, type LinkBody } from './api';
import { navigateTo } from './nav';
import { redirectWithIdToken, safeRedirectTarget } from './params';
import type { LiffProfile } from './sdk';
import { errorMessage, friendAddUrl, talkUrl, type LiffPageContext, type LiffSession } from './session';
import { CompletionView, FriendAddView, LiffErrorView, LiffLoadingView } from './views';

const AUTH_FAILED = 'LINE 認証情報の取得に失敗しました。LINE アプリ内で再度開いてください。';

/** 完了の画面。basicId があれば 2 秒後にトークへ移る */
export function CompletionStage({ session, profile, recovery, focusTitle }: { session: LiffSession; profile: LiffProfile; recovery: boolean; focusTitle?: boolean }) {
  const talk = talkUrl(session.botBasicId);
  useEffect(() => {
    if (!talk) return;
    const timer = setTimeout(() => navigateTo(talk), 2000);
    return () => clearTimeout(timer);
  }, [talk]);
  return <CompletionView profile={profile} recovery={recovery} refCode={session.params.get('ref')} talkHref={talk} focusTitle={focusTitle} />;
}

/**
 * 友だち追加のボタン。追加して LIFF に戻る（visibilitychange）と次をして完了の画面にする。
 * 1. 友だちになったかを確かめる  2. `/api/liff/link` をもう一度（初回は friends の行が無く 404 だったため）
 * 3. `?form=` があれば案内を 1 回だけ送る  4. listener を外す（戻るたびに二重に送らない）
 */
export function FriendAddStage({ session, profile }: { session: LiffSession; profile: LiffProfile }) {
  const [done, setDone] = useState(false);
  const formSent = useRef(false);
  useEffect(() => {
    const { liff, params } = session;
    let active = true;
    const onVisibilityChange = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { friendFlag } = await liff.getFriendship();
        if (!friendFlag) return;
        const idToken = liff.getIDToken();
        if (idToken) {
          const fresh = await liff.getProfile().catch(() => profile);
          await linkUser({
            idToken,
            displayName: fresh.displayName,
            existingUuid: getSavedUuid(),
            ref: orUndefined(params.get('ref')),
            ig: orUndefined(params.get('ig')),
            iga: orUndefined(params.get('iga')),
            igan: orUndefined(params.get('igan')),
            crossAccountToken: orUndefined(params.get('crossAccountToken')),
          });
        }
        const formId = params.get('form');
        if (formId && !formSent.current) {
          formSent.current = true;
          const fresh = await liff.getProfile().catch(() => profile);
          await sendFormLink({ profile: fresh, formId, idToken, params });
        }
        document.removeEventListener('visibilitychange', onVisibilityChange);
        if (active) setDone(true);
      } catch {
        // 確かめられなければ、次に戻ってきたときにもう一度
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [session, profile]);
  if (done) return <CompletionStage session={session} profile={profile} recovery={false} focusTitle />;
  return <FriendAddView profile={profile} addUrl={friendAddUrl(session.botBasicId)} />;
}

type LinkState =
  | { kind: 'loading' }
  | { kind: 'friend-add'; profile: LiffProfile }
  | { kind: 'done'; profile: LiffProfile; recovery: boolean }
  | { kind: 'error'; message: string };

/** `?page=` が無い・知らない値のとき。LIFF の URL そのものが友だち追加の URL */
export function LinkFlow({ session }: { session: LiffSession }) {
  const [state, setState] = useState<LinkState>({ kind: 'loading' });
  useEffect(() => {
    let active = true;
    const { liff, params } = session;
    const redirectUrl = safeRedirectTarget(params.get('redirect'));
    const ref = params.get('ref');
    (async () => {
      try {
        const existingUuid = getSavedUuid();
        const [profile, idToken, friendship] = await Promise.all([
          liff.getProfile(),
          Promise.resolve(liff.getIDToken()),
          liff.getFriendship(),
        ]);
        // 1. users との結び付け（友だちかどうかに依らず毎回）
        const linking = linkUser({
          idToken,
          displayName: profile.displayName,
          existingUuid,
          ref,
          ig: params.get('ig') || '',
          iga: params.get('iga') || '',
          igan: params.get('igan') || '',
        });
        // 2. アフィリエイトの流入
        if (ref) trackAffiliateClick(ref);
        // 3. 包んだ URL（/api/links/wrap）なら、結び付けを最大 500ms 待って移る
        if (redirectUrl) {
          await Promise.race([linking, new Promise((resolve) => setTimeout(resolve, 500))]);
          navigateTo(idToken ? redirectWithIdToken(redirectUrl, idToken, window.location.origin) : redirectUrl);
          return;
        }
        await linking;
        if (!active) return;
        if (!friendship.friendFlag) {
          setState({ kind: 'friend-add', profile });
          return;
        }
        const formId = params.get('form');
        if (formId) await sendFormLink({ profile, formId, idToken: liff.getIDToken(), params });
        if (active) setState({ kind: 'done', profile, recovery: Boolean(existingUuid) });
      } catch (err) {
        if (redirectUrl) {
          navigateTo(redirectUrl);
          return;
        }
        if (active) setState({ kind: 'error', message: errorMessage(err, 'エラーが発生しました') });
      }
    })();
    return () => {
      active = false;
    };
  }, [session]);

  switch (state.kind) {
    case 'loading':
      return <LiffLoadingView />;
    case 'friend-add':
      return <FriendAddStage session={session} profile={state.profile} />;
    case 'done':
      return <CompletionStage session={session} profile={state.profile} recovery={state.recovery} />;
    case 'error':
      return <LiffErrorView message={state.message} />;
  }
}

/** 関門の種類。`/api/liff/link` に送る項目と、待つかどうかが画面ごとに違う */
export type GateKind = 'salon' | 'event' | 'webinar' | 'affiliate';

/** 関門が送る `/api/liff/link` の本文 */
export function gateLinkBody(kind: GateKind, input: { idToken: string | null; profile: LiffProfile; params: URLSearchParams; existingUuid: string | null }): LinkBody {
  const { params } = input;
  const base: LinkBody = {
    idToken: input.idToken,
    displayName: input.profile.displayName,
    existingUuid: input.existingUuid,
    ref: orUndefined(params.get('ref')),
  };
  if (kind === 'webinar') return base;
  const withIg: LinkBody = {
    ...base,
    ig: orUndefined(params.get('ig')),
    iga: orUndefined(params.get('iga')),
    igan: orUndefined(params.get('igan')),
  };
  if (kind !== 'affiliate') return withIg;
  return { ...withIg, crossAccountToken: orUndefined(params.get('crossAccountToken')) };
}

type GateState =
  | { kind: 'loading' }
  | { kind: 'friend-add'; profile: LiffProfile }
  | { kind: 'ready'; ctx: LiffPageContext }
  | { kind: 'error'; message: string };

export interface FriendGateProps {
  session: LiffSession;
  kind: GateKind;
  children: (ctx: LiffPageContext) => ReactNode;
}

/**
 * 友だちでないと使えない画面の前に置く。予約・イベント・ウェビナーの API は friends の行を、
 * アフィリエイトは友だちを求めるので、友だちでなければ友だち追加の画面にする。
 * 結び付けはアフィリエイトだけ待つ（財布を取る前に users を確定させるため）
 */
export function FriendGate({ session, kind, children }: FriendGateProps) {
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  useEffect(() => {
    let active = true;
    const { liff, params } = session;
    (async () => {
      try {
        const [profile, idToken, accessToken, friendship] = await Promise.all([
          liff.getProfile(),
          Promise.resolve(liff.getIDToken()),
          Promise.resolve(liff.getAccessToken()),
          liff.getFriendship(),
        ]);
        const needed = kind === 'affiliate' ? accessToken : idToken;
        if (!needed) {
          if (active) setState({ kind: 'error', message: AUTH_FAILED });
          return;
        }
        const body = gateLinkBody(kind, { idToken, profile, params, existingUuid: getSavedUuid() });
        if (kind === 'affiliate') await linkUser(body);
        else void linkUser(body);
        if (kind === 'salon') {
          const ref = params.get('ref');
          if (ref) trackAffiliateClick(ref);
        }
        if (!active) return;
        if (!friendship.friendFlag) {
          setState({ kind: 'friend-add', profile });
          return;
        }
        setState({
          kind: 'ready',
          ctx: { session, liffId: session.liffId, lineUserId: profile.userId, profile, idToken: idToken ?? '', accessToken },
        });
      } catch (err) {
        if (active) setState({ kind: 'error', message: errorMessage(err, 'LIFF初期化エラー') });
      }
    })();
    return () => {
      active = false;
    };
  }, [session, kind]);

  switch (state.kind) {
    case 'loading':
      return <LiffLoadingView />;
    case 'friend-add':
      return <FriendAddStage session={session} profile={state.profile} />;
    case 'error':
      return <LiffErrorView message={state.message} />;
    case 'ready':
      return <>{children(state.ctx)}</>;
  }
}
