// LIFF SDK（https://static.line-scdn.net/liff/edge/versions/<版>/sdk.js）が window に置く `liff` の、
// この画面で使う分だけの型。SDK は pages/index.server.ts の head() で読む。
// 開発のときだけ、mock/ が同じ形の偽物を window.liff に置く（LINE のアプリが無くても描ける）。

/** 読み込む SDK の版。`edge/2`（2 系の最新）ではなく版を固定する。2026-11-26 に edge/2 の中身が 2.32.0 と同じことを etag で確かめた */
export const LIFF_SDK_VERSION = '2.32.0';
export const LIFF_SDK_URL = `https://static.line-scdn.net/liff/edge/versions/${LIFF_SDK_VERSION}/sdk.js`;

export interface LiffProfile {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
}

export interface LiffSdk {
  init(config: { liffId: string }): Promise<void>;
  isLoggedIn(): boolean;
  login(options?: { redirectUri?: string }): void;
  logout(): void;
  getProfile(): Promise<LiffProfile>;
  getIDToken(): string | null;
  getAccessToken(): string | null;
  getFriendship(): Promise<{ friendFlag: boolean }>;
  isInClient(): boolean;
  closeWindow(): void;
  openWindow(params: { url: string; external?: boolean }): void;
}

declare global {
  interface Window {
    liff?: LiffSdk;
  }
}

/** window.liff。SDK が読めていなければ例外（広告ブロッカーや通信の失敗） */
export function getLiff(): LiffSdk {
  const sdk = typeof window === 'undefined' ? undefined : window.liff;
  if (!sdk) throw new Error('LINE の読み込みに失敗しました。通信の状態を確かめて、もう一度開いてください。');
  return sdk;
}
