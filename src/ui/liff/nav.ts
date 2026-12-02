declare global {
  interface Window {
    __LIFF_MOCK__?: boolean;
  }
}

export function navigateTo(url: string): void {
  if (import.meta.env.DEV && window.__LIFF_MOCK__) {
    console.info('[liff mock] navigate', url);
    return;
  }
  window.location.href = url;
}
