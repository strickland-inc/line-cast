// LIFF の起動。
// 1. liff.init。ログインしていなければ liff.login で LINE ログインへ
// 2. LINE アプリの外で ID トークンが古ければ、logout してログインし直す（1 分に 1 回まで）
// 3. `GET /api/liff/config` で bot の basicId を取る
import { fetchBotBasicId } from './api';
import { isIdTokenStale, RELOGIN_GUARD_KEY, reloginAllowed, resolvePage, type LiffPage } from './params';
import type { LiffProfile, LiffSdk } from './sdk';

/** 起動が済んだ LIFF。各画面へ渡す */
export interface LiffSession {
  liff: LiffSdk;
  liffId: string;
  /** 友だち追加 `https://line.me/R/ti/p/<basicId>` とトーク `oaMessage` の URL に使う。取れなければ空 */
  botBasicId: string;
  page: LiffPage;
  params: URLSearchParams;
  /** `?page=book` の Google カレンダーの接続 ID（env の VITE_CALENDAR_CONNECTION_ID） */
  calendarConnectionId: string;
}

/** 友だちの確認が済んだ画面（予約・イベント・ウェビナー・アフィリエイト）へ渡すもの */
export interface LiffPageContext {
  session: LiffSession;
  liffId: string;
  lineUserId: string;
  profile: LiffProfile;
  /** ID トークン。予約・イベント・ウェビナー・フォームの API に Bearer で付ける */
  idToken: string;
  /** アクセストークン。アフィリエイトの API だけが使う */
  accessToken: string | null;
}

export type BootResult = { kind: 'ready'; session: LiffSession } | { kind: 'redirecting' };

export interface BootOptions {
  liff: LiffSdk;
  liffId: string;
  calendarConnectionId: string;
  /**
   * 今の URL を読む。liff.init のあとで呼ぶ（`https://liff.line.me/<ID>?page=...` で開くと、LINE は query を
   * `liff.state` に包んで渡し、init がそれを元の URL に戻す。init の前に読むと page も ref も取れない）
   */
  location: () => { href: string; pathname: string; search: string };
}

function readGuard(): number {
  try {
    return Number(sessionStorage.getItem(RELOGIN_GUARD_KEY) || 0);
  } catch {
    return 0;
  }
}

function writeGuard(now: number): void {
  try {
    sessionStorage.setItem(RELOGIN_GUARD_KEY, String(now));
  } catch {
    // sessionStorage が使えなくても、1 回はやり直す
  }
}

/** LINE アプリの外で ID トークンが古ければログインし直す。転送したら true */
export function forceReloginForStaleToken(liff: LiffSdk, href: string, now: number = Date.now()): boolean {
  if (liff.isInClient()) return false;
  if (!isIdTokenStale(liff.getIDToken(), now)) return false;
  if (!reloginAllowed(readGuard(), now)) return false;
  writeGuard(now);
  try {
    liff.logout();
  } catch {
    // logout に失敗しても、login がトークンを出し直す
  }
  liff.login({ redirectUri: href });
  return true;
}

export async function bootLiff(options: BootOptions): Promise<BootResult> {
  const { liff } = options;
  await liff.init({ liffId: options.liffId });
  const here = options.location();
  if (!liff.isLoggedIn()) {
    liff.login({ redirectUri: here.href });
    return { kind: 'redirecting' };
  }
  if (forceReloginForStaleToken(liff, here.href)) return { kind: 'redirecting' };
  const botBasicId = await fetchBotBasicId(options.liffId);
  const params = new URLSearchParams(here.search);
  return {
    kind: 'ready',
    session: {
      liff,
      liffId: options.liffId,
      botBasicId,
      page: resolvePage(here.pathname, params),
      params,
      calendarConnectionId: options.calendarConnectionId,
    },
  };
}

/** 友だち追加の URL。basicId が取れていなければ null（ボタンを押せない状態で出す） */
export function friendAddUrl(botBasicId: string): string | null {
  return botBasicId ? `https://line.me/R/ti/p/${botBasicId}` : null;
}

/** 完了の 2 秒後に移るトークの URL */
export function talkUrl(botBasicId: string): string | null {
  return botBasicId ? `https://line.me/R/oaMessage/${botBasicId}/` : null;
}

/**
 * 例外を、人に見せる文にする。通信の失敗（fetch の TypeError。Chrome は Failed to fetch、Safari は Load failed と
 * 英語で出る）は文を見せず、日本語の fallback にする
 */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return fallback;
  return err instanceof Error && err.message ? err.message : fallback;
}
