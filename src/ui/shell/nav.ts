import type { StaffRole } from './types';

export interface NavItem {
  label: string;
  href: string;
  roles?: StaffRole[];
  badge?: 'unanswered';
  danger?: boolean;
}

export interface NavGroup {
  label?: string;
  a11yLabel: string;
  items: NavItem[];
}

export const ADMIN_HOME = '/admin/friends';

export const adminNav: NavGroup[] = [
  {
    a11yLabel: 'メイン',
    items: [
      { label: '友だち管理', href: ADMIN_HOME },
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
      { label: 'リマインダー', href: '/admin/reminders' },
      { label: 'ウェビナー', href: '/admin/webinars' },
    ],
  },
  {
    label: '分析',
    a11yLabel: '分析',
    items: [
      { label: 'リファラルリンク', href: '/admin/inflow-links' },
      { label: 'アフィリエイト', href: '/admin/affiliates' },
      { label: 'コンバージョン計測', href: '/admin/conversions' },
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
      { label: 'LINE アカウント', href: '/admin/accounts', roles: ['owner', 'admin'] },
      { label: 'プール管理', href: '/admin/pools' },
      { label: 'ユーザー一覧', href: '/admin/users' },
      { label: 'BAN 検知', href: '/admin/health' },
      { label: '緊急コントロール', href: '/admin/emergency', danger: true },
    ],
  },
];

export function normalizePath(path: string): string {
  const bare = path.split(/[?#]/)[0] || '/';
  return bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
}

export function navMatch(href: string, currentPath: string): 'page' | 'section' | null {
  const path = normalizePath(currentPath);
  if (path === href) return 'page';
  return path.startsWith(`${href}/`) ? 'section' : null;
}

export function visibleNav(role: StaffRole | undefined, groups: NavGroup[] = adminNav): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || (role !== undefined && i.roles.includes(role))) }))
    .filter((g) => g.items.length > 0);
}

export function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}
