// 別の URL へ移る（LINE のトーク、友だち追加のあとの redirect、計測リンク）。
// テストで差し替えられるよう、location への代入はここだけで行う。
// 開発の偽物（mock/）で描いているときは移らずに記録だけする（撮っている途中で LINE へ飛ばないように）。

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
