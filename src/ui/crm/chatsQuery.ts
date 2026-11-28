// /admin/chats の URL の条件。loader（読む）と画面（書く）の両方で使うので、サーバーのコードを読み込まない。

export const CHAT_PAGE_SIZE = 300;
export const CHAT_MAX_LIMIT = 1000;

export type ChatStatusFilter = '' | 'unread' | 'in_progress' | 'resolved';

export interface ChatFilters {
  status: ChatStatusFilter;
  unanswered: boolean;
  friend: string;
  /** 一覧に出す数。「さらに読み込む」で 300 ずつ増やし、1000 で止める */
  limit: number;
  /** 古い会話を見るときのカーソル（最後の行の lastMessageAt と id） */
  beforeAt: string;
  beforeId: string;
  richMenu: boolean;
}

export function readChatFilters(url: URL): ChatFilters {
  const q = url.searchParams;
  const status = q.get('status');
  const limit = Number.parseInt(q.get('limit') ?? '', 10);
  return {
    status: status === 'unread' || status === 'in_progress' || status === 'resolved' ? status : '',
    unanswered: q.get('unanswered') === '1',
    friend: (q.get('friend') ?? '').slice(0, 100),
    limit: Number.isFinite(limit) ? Math.min(CHAT_MAX_LIMIT, Math.max(CHAT_PAGE_SIZE, limit)) : CHAT_PAGE_SIZE,
    beforeAt: (q.get('beforeAt') ?? '').slice(0, 40),
    beforeId: (q.get('beforeId') ?? '').slice(0, 100),
    richMenu: q.get('richMenu') === '1',
  };
}

/** 条件から URL を作る。既定の値は書かない */
export function chatsHref(filters: Partial<ChatFilters>): string {
  const q = new URLSearchParams();
  if (filters.unanswered) q.set('unanswered', '1');
  else if (filters.status) q.set('status', filters.status);
  if (filters.friend) q.set('friend', filters.friend);
  if (filters.limit && filters.limit > CHAT_PAGE_SIZE) q.set('limit', String(filters.limit));
  if (filters.beforeAt && filters.beforeId) {
    q.set('beforeAt', filters.beforeAt);
    q.set('beforeId', filters.beforeId);
  }
  if (filters.richMenu) q.set('richMenu', '1');
  const query = q.toString();
  return query ? `/admin/chats?${query}` : '/admin/chats';
}
