import type { StaffRole } from './types';

/**
 * Sidebar menu. Groups, order and labels follow the line-harness-oss admin, without its plugin market,
 * update news and update history.
 */
export interface NavItem {
  label: string;
  href: string;
  /** Roles that see the item. Omitted: everyone. Pages still check roles on the server. */
  roles?: StaffRole[];
  /** Shows the unanswered count. */
  badge?: 'unanswered';
  /** Drawn in the danger color (緊急コントロール). */
  danger?: boolean;
}

export interface NavGroup {
  /** Visible group label; the first group has none. */
  label?: string;
  /** Accessible name when there is no visible label. */
  a11yLabel: string;
  items: NavItem[];
}

export const ADMIN_HOME = '/admin';

export const adminNav: NavGroup[] = [
  {
    a11yLabel: 'メイン',
    items: [
      { label: 'ホーム', href: ADMIN_HOME },
      { label: '友だち管理', href: '/admin/friends' },
      { label: 'タグ管理', href: '/admin/tags' },
      { label: '個別チャット', href: '/admin/chats' },
    ],
  },
  {
    label: '配信',
    a11yLabel: '配信',
    items: [
      { label: '友だち追加時設定', href: '/admin/friend-add-settings' },
      { label: 'シナリオ配信', href: '/admin/scenarios' },
      { label: '一斉配信', href: '/admin/broadcasts' },
      { label: 'テンプレート', href: '/admin/templates' },
      { label: 'リッチメニュー', href: '/admin/rich-menus' },
      { label: 'リマインダ', href: '/admin/reminders' },
      { label: 'ウェビナー', href: '/admin/webinars' },
    ],
  },
  {
    label: '分析',
    a11yLabel: '分析',
    items: [
      { label: 'リファラルリンク', href: '/admin/inflow-links' },
      { label: 'アフィリエイト', href: '/admin/affiliates' },
      { label: 'CV計測', href: '/admin/conversions' },
      { label: 'マイル', href: '/admin/scoring' },
      { label: 'フォーム回答', href: '/admin/form-submissions' },
      { label: '重複検出', href: '/admin/duplicates' },
    ],
  },
  {
    label: '自動化',
    a11yLabel: '自動化',
    items: [
      { label: 'オートメーション', href: '/admin/automations' },
      { label: '自動返信ルール', href: '/admin/auto-replies' },
      { label: 'Webhook', href: '/admin/webhooks' },
      { label: '未対応', href: '/admin/notifications', badge: 'unanswered' },
    ],
  },
  {
    label: '予約',
    a11yLabel: '予約',
    items: [
      { label: '予約管理', href: '/admin/booking/bookings' },
      { label: 'メニュー', href: '/admin/booking/menus' },
      { label: 'スタッフ', href: '/admin/booking/staff' },
      { label: 'イベント予約', href: '/admin/events' },
    ],
  },
  {
    label: '設定',
    a11yLabel: '設定',
    items: [
      { label: 'スタッフ管理', href: '/admin/staff', roles: ['owner'] },
      { label: 'LINEアカウント', href: '/admin/accounts', roles: ['owner', 'admin'] },
      { label: 'プール管理', href: '/admin/pools' },
      { label: 'ユーザー一覧', href: '/admin/users' },
      { label: 'BAN検知', href: '/admin/health' },
      { label: '緊急コントロール', href: '/admin/emergency', danger: true },
    ],
  },
];

/** Strip the query, hash and trailing slash. */
export function normalizePath(path: string): string {
  const bare = path.split(/[?#]/)[0] || '/';
  return bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
}

/**
 * How a menu item relates to the current path:
 * `page` on the item's own URL, `section` on a page under it
 * (e.g. /admin/scenarios/detail under シナリオ配信), else null.
 * Home matches only itself.
 */
export function navMatch(href: string, currentPath: string): 'page' | 'section' | null {
  const path = normalizePath(currentPath);
  if (path === href) return 'page';
  if (href === ADMIN_HOME) return null;
  return path.startsWith(`${href}/`) ? 'section' : null;
}

export function visibleNav(role: StaffRole | undefined, groups: NavGroup[] = adminNav): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || (role !== undefined && i.roles.includes(role))) }))
    .filter((g) => g.items.length > 0);
}

/** 「99+」 above 99, like the current admin. */
export function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}
