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
