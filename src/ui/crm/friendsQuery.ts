// /admin/friends の URL の条件。loader（読む）と画面（書く）の両方で使うので、サーバーのコードを読み込まない。

export const FRIENDS_PAGE_SIZE = 20;

export interface FriendFilters {
  search: string;
  tagId: string;
  handled: 'all' | 'unhandled';
  sort: 'recent' | 'oldest';
  page: number;
}

export function readFriendFilters(url: URL): FriendFilters {
  const q = url.searchParams;
  const page = Number.parseInt(q.get('page') ?? '1', 10);
  return {
    search: (q.get('search') ?? '').trim().slice(0, 100),
    tagId: (q.get('tagId') ?? '').slice(0, 100),
    handled: q.get('handled') === 'unhandled' ? 'unhandled' : 'all',
    sort: q.get('sort') === 'oldest' ? 'oldest' : 'recent',
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 100_000) : 1,
  };
}

/** 条件から URL を作る。既定の値は書かない。条件を変えたら1ページ目へ戻すので、page は明示したときだけ */
export function friendsHref(filters: Partial<FriendFilters>): string {
  const q = new URLSearchParams();
  if (filters.search) q.set('search', filters.search);
  if (filters.tagId) q.set('tagId', filters.tagId);
  if (filters.handled === 'unhandled') q.set('handled', 'unhandled');
  if (filters.sort === 'oldest') q.set('sort', 'oldest');
  if (filters.page && filters.page > 1) q.set('page', String(filters.page));
  const query = q.toString();
  return query ? `/admin/friends?${query}` : '/admin/friends';
}
