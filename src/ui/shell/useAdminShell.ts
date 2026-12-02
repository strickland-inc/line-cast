import { useShared } from '@void/react';
import type { AdminShellData } from './types';

export function useAdminShell(): AdminShellData {
  const shared = useShared() as { adminShell?: AdminShellData } | undefined;
  return shared?.adminShell ?? {};
}
