export const INBOX_PAGE_SIZE = 50;
export const INBOX_LONG_WAIT_MINUTES = 60;

export interface InboxFilters {
  q: string;
  longWaitOnly: boolean;
  account: string;
  page: number;
}

export const EMPTY_INBOX_FILTERS: InboxFilters = { q: '', longWaitOnly: false, account: '', page: 1 };

export function parseInboxFilters(query: (name: string) => string | undefined | null): InboxFilters {
  const page = Number.parseInt(query('page') ?? '', 10);
  const flag = query('long');
  return {
    q: (query('q') ?? '').trim().slice(0, 100),
    longWaitOnly: flag === '1' || flag === 'true',
    account: (query('account') ?? '').trim().slice(0, 100),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

export function inboxHref(filters: Partial<InboxFilters>): string {
  const q = new URLSearchParams();
  if (filters.q) q.set('q', filters.q);
  if (filters.longWaitOnly) q.set('long', '1');
  if (filters.account) q.set('account', filters.account);
  if (filters.page && filters.page > 1) q.set('page', String(filters.page));
  const text = q.toString();
  return text ? `/admin/notifications?${text}` : '/admin/notifications';
}

export function formatWait(minutes: number): string {
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間`;
  return `${Math.floor(hours / 24)}日`;
}

export function formatWaitAgo(minutes: number): string {
  const wait = formatWait(minutes);
  return minutes < 1 ? wait : `${wait}前`;
}
