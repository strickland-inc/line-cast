// `GET /api/friends`（MCP と SDK が呼ぶ）、`/count`、`/ref-stats`。
import { db } from 'void/db';
import { serializeFriend, type FriendRow } from '../friends/friends';
import { pageEnvelope } from '../http';
import { rawSql } from '../mileage/raw';
import { getFriendTagsByIds, serializeTag } from '../tags/tags';

export interface FriendListQuery {
  limit: number;
  offset: number;
  tagId?: string;
  lineAccountId?: string;
  search?: string;
  includeTags: boolean;
  includeChatStatus: boolean;
  sort: 'recent' | 'oldest';
  unhandledOnly: boolean;
  /** `metadata.<key>=<value>` の組 */
  metadata: Array<[string, string]>;
}

/**
 * query を読む。limit・offset は Number() のまま読む（line-harness-oss と同じ。検査なし）。
 * ただし数でない値は SQL に NaN を渡さないよう既定値にする。
 */
export function readFriendListQuery(url: URL): FriendListQuery {
  const q = url.searchParams;
  const num = (name: string, fallback: number) => {
    const raw = q.get(name);
    const n = Number(raw ?? fallback);
    return Number.isFinite(n) ? n : fallback;
  };
  const metadata: Array<[string, string]> = [];
  for (const [key, value] of q.entries()) {
    if (key.startsWith('metadata.')) metadata.push([key.slice('metadata.'.length), value]);
  }
  return {
    limit: num('limit', 50),
    offset: num('offset', 0),
    tagId: q.get('tagId') || undefined,
    lineAccountId: q.get('lineAccountId') || undefined,
    search: q.get('search') || undefined,
    includeTags: q.get('includeTags') !== 'false',
    includeChatStatus: q.get('includeChatStatus') === 'true',
    sort: q.get('sort') === 'oldest' ? 'oldest' : 'recent',
    unhandledOnly: q.get('handled') === 'unhandled',
    metadata,
  };
}

/** 友だちごとの最新の chats の status。行が無ければ resolved（/api/chats の一覧と同じ） */
const LATEST_CHAT_STATUS = `COALESCE((SELECT status FROM chats c WHERE c.friend_id = f.id ORDER BY c.created_at DESC LIMIT 1), 'resolved')`;

type FriendSqlRow = Record<string, unknown> & { id: string };

/** 生の行（snake_case）を Drizzle の行の形に直す */
function toFriendRow(r: FriendSqlRow): FriendRow {
  return {
    id: r.id,
    lineUserId: r.line_user_id as string,
    displayName: (r.display_name as string | null) ?? null,
    pictureUrl: (r.picture_url as string | null) ?? null,
    statusMessage: (r.status_message as string | null) ?? null,
    isFollowing: Number(r.is_following ?? 0),
    metadata: (r.metadata as string) ?? '{}',
    refCode: (r.ref_code as string | null) ?? null,
    lineAccountId: (r.line_account_id as string | null) ?? null,
    userId: (r.user_id as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  } as FriendRow;
}

export async function listFriends(query: FriendListQuery) {
  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (query.tagId) {
    conditions.push('EXISTS (SELECT 1 FROM friend_tags ft WHERE ft.friend_id = f.id AND ft.tag_id = ?)');
    binds.push(query.tagId);
  }
  if (query.lineAccountId) {
    conditions.push('f.line_account_id = ?');
    binds.push(query.lineAccountId);
  }
  if (query.search) {
    conditions.push('f.display_name LIKE ?');
    binds.push(`%${query.search}%`);
  }
  if (query.unhandledOnly) conditions.push(`${LATEST_CHAT_STATUS} = 'unread'`);
  for (const [key, value] of query.metadata) {
    conditions.push(`json_extract(f.metadata, '$.' || ?) = ?`);
    binds.push(key, value);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [countRow] = await db.all<{ count: number }>(rawSql(`SELECT COUNT(*) AS count FROM friends f ${where}`, binds));
  const total = countRow?.count ?? 0;

  const select = query.includeChatStatus
    ? `f.*, tl.name AS first_tracked_link_name, ${LATEST_CHAT_STATUS} AS chat_status`
    : 'f.*';
  const from = query.includeChatStatus
    ? 'FROM friends f LEFT JOIN tracked_links tl ON tl.id = f.first_tracked_link_id'
    : 'FROM friends f';
  const direction = query.sort === 'oldest' ? 'ASC' : 'DESC';
  let rows: FriendSqlRow[];
  if (query.search) {
    // 完全一致（大小無視）→ 前方一致 → 語頭（半角・全角スペースの後）→ 部分一致、同順位は作成日時
    const s = query.search;
    rows = await db.all<FriendSqlRow>(
      rawSql(
        `SELECT ${select},
                CASE WHEN f.display_name LIKE ? THEN 0
                     WHEN f.display_name LIKE ? THEN 1
                     WHEN f.display_name LIKE ? OR f.display_name LIKE ? THEN 2
                     ELSE 3 END AS match_score
         ${from} ${where}
         ORDER BY match_score ASC, f.created_at ${direction}
         LIMIT ? OFFSET ?`,
        [s, `${s}%`, `% ${s}%`, `%　${s}%`, ...binds, query.limit, query.offset],
      ),
    );
  } else {
    rows = await db.all<FriendSqlRow>(
      rawSql(`SELECT ${select} ${from} ${where} ORDER BY f.created_at ${direction} LIMIT ? OFFSET ?`, [
        ...binds,
        query.limit,
        query.offset,
      ]),
    );
  }

  const ids = rows.map((r) => r.id);
  const tagsByFriend = query.includeTags ? await getFriendTagsByIds(ids) : new Map();
  const base = rows.map((r) => {
    const friend = serializeFriend(toFriendRow(r));
    const tags = (tagsByFriend.get(r.id) ?? []).map(serializeTag);
    if (!query.includeChatStatus) return { ...friend, tags };
    return {
      ...friend,
      firstTrackedLinkName: (r.first_tracked_link_name as string | null) ?? null,
      chatStatus: ((r.chat_status as string | null) ?? 'resolved') as 'unread' | 'in_progress' | 'resolved',
      tags,
    };
  });

  let items: unknown[] = base;
  if (query.includeChatStatus && ids.length > 0) {
    const status = await chatStatusDetails(ids);
    items = base.map((f) => {
      const chatStatus = (f as { chatStatus: string }).chatStatus;
      const inc = status.incoming.get(f.id);
      const sc = status.scenario.get(f.id);
      return {
        ...f,
        latestIncomingMessage: inc ? { content: inc.content, messageType: inc.message_type, createdAt: inc.created_at } : null,
        latestOutgoingAt: status.outgoing.get(f.id) ?? null,
        activeScenario: sc ? { name: sc.scenario_name, status: sc.status } : null,
        handled: chatStatus !== 'unread',
      };
    });
  }
  return pageEnvelope(items, total, { limit: query.limit, offset: query.offset });
}

/** 一覧の1ページ分の、最新の受信・最新の送信（test を除く）・進行中のシナリオ */
async function chatStatusDetails(ids: string[]) {
  const incoming = new Map<string, { content: string; message_type: string; created_at: string }>();
  const outgoing = new Map<string, string>();
  const scenario = new Map<string, { scenario_name: string; status: string }>();
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const ph = chunk.map(() => '?').join(',');
    const [inc, out, sc] = await Promise.all([
      db.all<{ friend_id: string; content: string; message_type: string; created_at: string }>(
        rawSql(
          `SELECT friend_id, content, message_type, created_at FROM (
             SELECT friend_id, content, message_type, created_at,
                    ROW_NUMBER() OVER (PARTITION BY friend_id ORDER BY created_at DESC) AS rn
               FROM messages_log WHERE direction = 'incoming' AND friend_id IN (${ph})
           ) WHERE rn = 1`,
          chunk,
        ),
      ),
      db.all<{ friend_id: string; max_at: string }>(
        rawSql(
          `SELECT friend_id, MAX(created_at) AS max_at FROM messages_log
            WHERE direction = 'outgoing' AND (delivery_type IS NULL OR delivery_type != 'test') AND friend_id IN (${ph})
            GROUP BY friend_id`,
          chunk,
        ),
      ),
      db.all<{ friend_id: string; scenario_name: string; status: string }>(
        rawSql(
          `SELECT fs.friend_id, s.name AS scenario_name, fs.status FROM (
             SELECT friend_id, scenario_id, status,
                    ROW_NUMBER() OVER (PARTITION BY friend_id ORDER BY started_at DESC) AS rn
               FROM friend_scenarios WHERE status IN ('active', 'delivering') AND friend_id IN (${ph})
           ) fs JOIN scenarios s ON s.id = fs.scenario_id WHERE fs.rn = 1`,
          chunk,
        ),
      ),
    ]);
    for (const r of inc) incoming.set(r.friend_id, r);
    for (const r of out) outgoing.set(r.friend_id, r.max_at);
    for (const r of sc) scenario.set(r.friend_id, r);
  }
  return { incoming, outgoing, scenario };
}

/** `lineAccountId` があればそのアカウントのフォロー中だけ、無ければブロック済みも含む全行 */
export async function countFriends(lineAccountId?: string): Promise<number> {
  const [row] = lineAccountId
    ? await db.all<{ count: number }>(
        rawSql('SELECT COUNT(*) AS count FROM friends WHERE is_following = 1 AND line_account_id = ?', [lineAccountId]),
      )
    : await db.all<{ count: number }>(rawSql('SELECT COUNT(*) AS count FROM friends'));
  return row?.count ?? 0;
}

/** 流入コード別の友だち数（is_following を見ない） */
export async function refStats(lineAccountId?: string) {
  const where = lineAccountId ? 'WHERE line_account_id = ? AND ref_code IS NOT NULL' : 'WHERE ref_code IS NOT NULL';
  const binds = lineAccountId ? [lineAccountId] : [];
  const routes = await db.all<{ ref_code: string; count: number }>(
    rawSql(`SELECT ref_code, COUNT(*) AS count FROM friends ${where} GROUP BY ref_code ORDER BY count DESC`, binds),
  );
  const [total] = await db.all<{ count: number }>(rawSql(`SELECT COUNT(*) AS count FROM friends ${where}`, binds));
  return {
    routes: routes.map((r) => ({ refCode: r.ref_code, friendCount: r.count })),
    totalWithRef: total?.count ?? 0,
  };
}
