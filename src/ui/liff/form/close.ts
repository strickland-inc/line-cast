// 画面を閉じる。LINE アプリの中は liff.closeWindow、外は window.close
import type { LiffSdk } from '../sdk';

export function closeFormWindow(liff: LiffSdk): void {
  if (liff.isInClient()) liff.closeWindow();
  else window.close();
}
