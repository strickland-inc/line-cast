import { fetchBotBasicId } from './api';
import { isIdTokenStale, RELOGIN_GUARD_KEY, reloginAllowed, resolvePage, type LiffPage } from './params';
import type { LiffProfile, LiffSdk } from './sdk';

export interface LiffSession {
  liff: LiffSdk;
  liffId: string;
  botBasicId: string;
  page: LiffPage;
  params: URLSearchParams;
  calendarConnectionId: string;
}

export interface LiffPageContext {
  session: LiffSession;
  liffId: string;
  lineUserId: string;
  profile: LiffProfile;
  idToken: string;
  accessToken: string | null;
}

export type BootResult = { kind: 'ready'; session: LiffSession } | { kind: 'redirecting' };

export interface BootOptions {
  liff: LiffSdk;
  liffId: string;
  calendarConnectionId: string;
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
  }
}

export function forceReloginForStaleToken(liff: LiffSdk, href: string, now: number = Date.now()): boolean {
  if (liff.isInClient()) return false;
  if (!isIdTokenStale(liff.getIDToken(), now)) return false;
  if (!reloginAllowed(readGuard(), now)) return false;
  writeGuard(now);
  try {
    liff.logout();
  } catch {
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

export function friendAddUrl(botBasicId: string): string | null {
  return botBasicId ? `https://line.me/R/ti/p/${botBasicId}` : null;
}

export function talkUrl(botBasicId: string): string | null {
  return botBasicId ? `https://line.me/R/oaMessage/${botBasicId}/` : null;
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return fallback;
  return err instanceof Error && err.message ? err.message : fallback;
}
