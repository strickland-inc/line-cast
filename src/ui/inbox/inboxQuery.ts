// /admin/notifications の URL の条件。loader（読む）と画面（書く）の両方で使うので、サーバーのコードを読み込まない。

export const INBOX_PAGE_SIZE = 50;
/** 「1時間以上のみ」の境（分） */
export const INBOX_LONG_WAIT_MINUTES = 60;

export interface InboxFilters {
  /** 表示名の部分一致 */
  q: string;
  /** 1時間以上待っている友だちだけ */
  longWaitOnly: boolean;
  /** LINE アカウントの id。空なら全アカウント */
  account: string;
  page: number;
}

export const EMPTY_INBOX_FILTERS: InboxFilters = { q: '', longWaitOnly: false, account: '', page: 1 };

/** URL の query から絞り込みを読む。壊れた値は既定に戻す */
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

/** 条件から URL を作る。既定の値は書かない */
export function inboxHref(filters: Partial<InboxFilters>): string {
  const q = new URLSearchParams();
  if (filters.q) q.set('q', filters.q);
  if (filters.longWaitOnly) q.set('long', '1');
  if (filters.account) q.set('account', filters.account);
  if (filters.page && filters.page > 1) q.set('page', String(filters.page));
  const text = q.toString();
  return text ? `/admin/notifications?${text}` : '/admin/notifications';
}

/** 待ち時間（分）を「5分」「3時間」「2日」と書く。1分未満は「たった今」 */
export function formatWait(minutes: number): string {
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間`;
  return `${Math.floor(hours / 24)}日`;
}

/** 行の経過時間。「たった今 / N分前 / N時間前 / N日前」 */
export function formatWaitAgo(minutes: number): string {
  const wait = formatWait(minutes);
  return minutes < 1 ? wait : `${wait}前`;
}
