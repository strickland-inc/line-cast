// 枠を付けない画面（ログイン、開発用の部品の見本）の layout。CSS だけ読む。
// ページで `export const layout = 'bare'` と書くと、pages/admin/layout.tsx の代わりにこれが包む。
import '../../../src/styles/tokens.css';
import '../../../src/styles/base.css';
import '../../../src/styles/components.css';
import type { ReactNode } from 'react';

export default function BareLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
