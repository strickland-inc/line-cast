export type StaffRole = 'owner' | 'admin' | 'staff';

export interface ShellStaff {
  name: string;
  role: StaffRole;
}

export interface ShellLineAccount {
  id: string;
  name: string;
  displayName?: string | null;
  basicId?: string | null;
  pictureUrl?: string | null;
  isActive?: boolean;
}

export interface ShellQuotaNotice {
  level: 'warning' | 'error';
  title: string;
  message: string;
  href?: string;
}

export interface AdminShellData {
  staff?: ShellStaff | null;
  accounts?: ShellLineAccount[];
  selectedAccountId?: string | null;
  unansweredCount?: number;
  quota?: ShellQuotaNotice | null;
  endpoints?: Partial<ShellEndpoints>;
}

export interface ShellEndpoints {
  selectAccount: string;
  logout: string;
}

export const DEFAULT_SHELL_ENDPOINTS: ShellEndpoints = {
  selectAccount: '/admin/select-account',
  logout: '/admin/logout',
};

export const ADMIN_SHELL_SHARED_KEY = 'adminShell';

export const roleLabel: Record<StaffRole, string> = {
  owner: 'オーナー',
  admin: '管理者',
  staff: 'スタッフ',
};

export function accountLabel(account: ShellLineAccount): string {
  return account.displayName || account.name;
}
