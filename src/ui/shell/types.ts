// 管理画面の枠の使い方（画面の作り手向け）
// - 枠のデータは middleware/07.admin-shell.ts が /admin の全ページで1回だけ読み、shared の `adminShell` に入れる。
//   未ログインは middleware が /admin/login へ送る。それでも loader と action の先頭で必ず requirePageStaff(c, ...役割) を呼ぶ
// - loader で役割を読む:  const staff = await requirePageStaff(c);  staff.role は 'owner' | 'admin' | 'staff'
// - loader で選択中のアカウントを読む:  import { readSelectedAccountId } from '<root>/src/server/admin-shell';
//   const accountId = await readSelectedAccountId(c);   // string | null（0件のときだけ null。有効なアカウントだけ）
// - 画面の部品で読む:  import { useAdminShell } from '<root>/src/ui/shell/useAdminShell';
//   const { staff, selectedAccountId } = useAdminShell();  ボタンの出し分けは loader が返す canXxx を優先する
// - アカウントの切り替えは POST /admin/select-account（accountId, returnTo）→ cookie lc_account → returnTo へ戻る。
//   切り替えるとページの loader が新しい値で動き直す。画面側で cookie を読み書きしない
/**
 * Data the admin shell (pages/admin/layout.tsx) needs. middleware/07.admin-shell.ts
 * fills it as shared data under the `adminShell` key for every /admin page.
 *
 * Every field is optional at runtime so the shell still renders (with empty
 * states) on pages that run without the middleware (tests, the bare layout).
 */

export type StaffRole = 'owner' | 'admin' | 'staff';

export interface ShellStaff {
  /** Display name of the signed-in staff member. */
  name: string;
  role: StaffRole;
}

/** One LINE official account in the switcher. Subset of `GET /api/line-accounts`. */
export interface ShellLineAccount {
  id: string;
  /** Internal name (`name`). */
  name: string;
  /** LINE display name; shown instead of `name` when present. */
  displayName?: string | null;
  /** e.g. `@123abcde`. */
  basicId?: string | null;
  pictureUrl?: string | null;
  isActive?: boolean;
}

/** Usage limit notice shown above every page (QuotaBanner in the old admin). */
export interface ShellQuotaNotice {
  level: 'warning' | 'error';
  title: string;
  message: string;
  href?: string;
}

export interface AdminShellData {
  staff?: ShellStaff | null;
  accounts?: ShellLineAccount[];
  /** Id of the account every screen filters by; null when none is chosen. */
  selectedAccountId?: string | null;
  /** Unanswered conversations, shown as a count on 「未対応」. */
  unansweredCount?: number;
  quota?: ShellQuotaNotice | null;
  /**
   * Form targets. The shell posts plain HTML forms to these URLs:
   * - selectAccount: fields `accountId` and `returnTo` (current path); the
   *   handler stores the choice (cookie or session) and redirects to `returnTo`.
   * - logout: no fields; the handler ends the session and redirects to
   *   `/admin/login`.
   * Defaults are in `DEFAULT_SHELL_ENDPOINTS`.
   */
  endpoints?: Partial<ShellEndpoints>;
}

export interface ShellEndpoints {
  selectAccount: string;
  logout: string;
}

/** Placeholder targets until the server module defines the real handlers. */
export const DEFAULT_SHELL_ENDPOINTS: ShellEndpoints = {
  selectAccount: '/admin/select-account',
  logout: '/admin/logout',
};

/** Key under shared data that holds `AdminShellData`. */
export const ADMIN_SHELL_SHARED_KEY = 'adminShell';

export const roleLabel: Record<StaffRole, string> = {
  owner: 'オーナー',
  admin: '管理者',
  staff: 'スタッフ',
};

export function accountLabel(account: ShellLineAccount): string {
  return account.displayName || account.name;
}
