// LIFF と公開ページ（pages/index.tsx、pages/[...path].tsx）の layout。CSS だけ読む。
// ページで `export const layout = 'liff'` と書くと、これが包む（管理画面の layout は通らない）。
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/pages/liff.css';
import type { ReactNode } from 'react';

export default function LiffLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
