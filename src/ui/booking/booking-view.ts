// /admin/booking/bookings の絞り込み・期間分け・並べ替え。日付は JST で決める。
import { jstParts, jstToday } from './format';

export type BookingStatus = 'requested' | 'confirmed' | 'rejected' | 'expired' | 'cancelled' | 'completed' | 'no_show';
export type BookingAction = 'approve' | 'reject' | 'cancel' | 'no_show' | 'complete';
export type TimeGroup = 'today' | 'upcoming' | 'past';
export type PeriodFilter = 'today_onward' | 'today' | 'upcoming' | 'past' | 'all';
export type StatusFilter = 'all' | BookingStatus;
export type SortOrder = 'starts' | 'received';

export interface BookingRow {
  id: string;
  friend_id: string;
  friend_name: string | null;
  staff_name: string | null;
  menu_name: string | null;
  starts_at: string;
  ends_at: string;
  status: BookingStatus;
  customer_note: string | null;
  price_at_booking: number;
  requested_at: string;
}

export const PERIOD_OPTIONS: Array<{ value: PeriodFilter; label: string }> = [
  { value: 'today_onward', label: '今日以降' },
  { value: 'today', label: '今日' },
  { value: 'upcoming', label: '明日以降' },
  { value: 'past', label: '過去' },
  { value: 'all', label: '全期間' },
];

export const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'すべて' },
  { value: 'requested', label: '未承認' },
  { value: 'confirmed', label: '確定' },
  { value: 'completed', label: '完了' },
  { value: 'cancelled', label: 'キャンセル' },
  { value: 'rejected', label: '拒否' },
  { value: 'expired', label: '期限切れ' },
  { value: 'no_show', label: '無断' },
];

export const SORT_OPTIONS: Array<{ value: SortOrder; label: string }> = [
  { value: 'starts', label: '予約日時が近い順' },
  { value: 'received', label: '受付が新しい順' },
];

export const STATUS_LABEL: Record<BookingStatus, string> = {
  requested: '未承認',
  confirmed: '確定',
  completed: '完了',
  cancelled: 'キャンセル',
  rejected: '拒否',
  expired: '期限切れ',
  no_show: '無断',
};

export const ACTION_LABEL: Record<BookingAction, string> = {
  approve: '承認',
  reject: '拒否',
  complete: '完了',
  no_show: '無断',
  cancel: '取消',
};

/** 状態ごとに出す操作。それ以外は「操作なし」 */
export function actionsFor(status: BookingStatus): BookingAction[] {
  if (status === 'requested') return ['approve', 'reject'];
  if (status === 'confirmed') return ['complete', 'no_show', 'cancel'];
  return [];
}

export function readPeriod(value: string | undefined): PeriodFilter {
  return PERIOD_OPTIONS.some((o) => o.value === value) ? (value as PeriodFilter) : 'today_onward';
}

export function readStatus(value: string | undefined): StatusFilter {
  return STATUS_OPTIONS.some((o) => o.value === value) ? (value as StatusFilter) : 'all';
}

export function readSort(value: string | undefined): SortOrder {
  return value === 'received' ? 'received' : 'starts';
}

/** 予約日（JST）が今日より前か、今日か、明日以降か */
export function timeGroupOf(startsAt: string, today: string): TimeGroup {
  const day = jstParts(startsAt)?.ymd ?? '';
  if (day < today) return 'past';
  if (day === today) return 'today';
  return 'upcoming';
}

export function matchesPeriod(group: TimeGroup, period: PeriodFilter): boolean {
  switch (period) {
    case 'today_onward':
      return group !== 'past';
    case 'today':
      return group === 'today';
    case 'upcoming':
      return group === 'upcoming';
    case 'past':
      return group === 'past';
    default:
      return true;
  }
}

/** 受付から 72 時間以内なら「NEW」 */
export function isRecentlyReceived(requestedAt: string, now: Date = new Date()): boolean {
  const at = jstParts(requestedAt)?.date.getTime();
  if (at === undefined) return false;
  return now.getTime() - at <= 72 * 3600_000 && now.getTime() >= at;
}

function time(value: string): number {
  return jstParts(value)?.date.getTime() ?? 0;
}

/** 予約日時が近い順（過去は新しい日付から）か、受付が新しい順 */
export function sortBookings(rows: BookingRow[], sort: SortOrder, group: TimeGroup): BookingRow[] {
  const copy = [...rows];
  if (sort === 'received') return copy.sort((a, b) => time(b.requested_at) - time(a.requested_at));
  return copy.sort((a, b) => (group === 'past' ? time(b.starts_at) - time(a.starts_at) : time(a.starts_at) - time(b.starts_at)));
}

export interface BookingView {
  counts: { requested: number; today: number; upcoming: number; past: number };
  statusCounts: Record<StatusFilter, number>;
  groups: Record<TimeGroup, BookingRow[]>;
  total: number;
}

/** 件数（絞り込み前）と、絞り込んで期間ごとに分けた行 */
export function buildBookingView(
  rows: BookingRow[],
  filters: { period: PeriodFilter; status: StatusFilter; sort: SortOrder },
  now: Date = new Date(),
): BookingView {
  const today = jstToday(now);
  const counts = { requested: 0, today: 0, upcoming: 0, past: 0 };
  const statusCounts = Object.fromEntries(STATUS_OPTIONS.map((o) => [o.value, 0])) as Record<StatusFilter, number>;
  const groups: Record<TimeGroup, BookingRow[]> = { today: [], upcoming: [], past: [] };
  for (const row of rows) {
    const group = timeGroupOf(row.starts_at, today);
    counts[group] += 1;
    if (row.status === 'requested') counts.requested += 1;
    if (!matchesPeriod(group, filters.period)) continue;
    statusCounts.all += 1;
    statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    if (filters.status !== 'all' && row.status !== filters.status) continue;
    groups[group].push(row);
  }
  for (const group of ['today', 'upcoming', 'past'] as const) groups[group] = sortBookings(groups[group], filters.sort, group);
  return { counts, statusCounts, groups, total: groups.today.length + groups.upcoming.length + groups.past.length };
}

/** 要望の 45 字のプレビュー */
export function notePreview(note: string, max = 45): string {
  const chars = Array.from(note.replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}
