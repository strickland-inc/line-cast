import { useShared } from '@void/react';
import type { AdminShellData } from './types';

/**
 * The admin shell data (signed-in staff, LINE accounts, selected account) in a
 * page component. middleware/07.admin-shell.ts fills it on every /admin page.
 * For showing or hiding buttons by role, prefer `canXxx` flags returned by the
 * page's loader: the server decides, and the action checks again.
 */
export function useAdminShell(): AdminShellData {
  const shared = useShared() as { adminShell?: AdminShellData } | undefined;
  return shared?.adminShell ?? {};
}
