import type { LiffSdk } from '../sdk';

export function closeFormWindow(liff: LiffSdk): void {
  if (liff.isInClient()) liff.closeWindow();
  else window.close();
}
