// 管理画面の枠。スキップリンク、ヘッダー（製品名・ログイン中のスタッフ・ログアウト）、
// LINE アカウントの切り替え、サイドバーのメニュー、<main id="main">。
// 中身のデータは shared の `adminShell`（型は src/ui/shell/types.ts の AdminShellData）。
// 入れるのは middleware/07.admin-shell.ts（/admin の全ページで1回）。
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import { useRouter } from '@void/react';
import type { ReactNode } from 'react';
import { AdminShell } from '../../src/ui/shell/AdminShell';
import { useAdminShell } from '../../src/ui/shell/useAdminShell';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const data = useAdminShell();
  const router = useRouter();
  return (
    <AdminShell data={data} currentPath={router.path}>
      {children}
    </AdminShell>
  );
}
