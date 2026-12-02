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

export function getLiff(): LiffSdk {
  const sdk = typeof window === 'undefined' ? undefined : window.liff;
  if (!sdk) throw new Error('LINE の読み込みに失敗しました。通信の状態を確かめて、もう一度開いてください。');
  return sdk;
}
