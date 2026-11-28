// 要対応の会話（MCP の list_conversations・get_conversation が呼ぶ）。
// 最後の受信（postback を除く）が最後の手動送信より新しく、最新の chats が resolved でない、フォロー中の友だち。
import { db, sql } from 'void/db';
import { ApiError } from '../http';
import { rawSql } from '../mileage/raw';

export interface ConversationListOptions {
  lineAccountId?: string;
  minHoursSince: number;
  maxHoursSince: number | null;
  limit: number;
  offset: number;
}

/** query は Number() で読む（line-harness-oss と同じ）。limit は 200 まで */
export function readConversationListQuery(query: (name: string) => string | undefined): ConversationListOptions {
  const max = query('maxHoursSince');
  return {
    lineAccountId: query('lineAccountId') || undefined,
    minHoursSince: Number(query('minHoursSince') ?? '0'),
    maxHoursSince: max !== undefined ? Number(max) : null,
    limit: Math.min(Number(query('limit') ?? '50'), 200),
    offset: Number(query('offset') ?? '0'),
  };
}

const HOURS_SINCE = `((strftime('%s', 'now') - strftime('%s', li.at)) / 3600.0)`;

const BASE_CTES = `
  last_incoming AS (
    SELECT friend_id, MAX(created_at) AS at FROM messages_log
     WHERE direction = 'incoming' AND (source IS NULL OR source != 'postback')
     GROUP BY friend_id
  ),
  last_human AS (
    SELECT friend_id, MAX(created_at) AS at FROM messages_log
     WHERE direction = 'outgoing' AND source = 'manual' GROUP BY friend_id
  ),
  latest_chat AS (
    SELECT friend_id, status, MAX(created_at) AS created_at FROM chats GROUP BY friend_id
  )`;

function whereClause(opts: ConversationListOptions): { text: string; values: unknown[] } {
  const values: unknown[] = [opts.minHoursSince];
  let text = `
    WHERE f.is_following = 1
      AND (lh.at IS NULL OR lh.at < li.at)
      AND COALESCE(lc.status, 'unread') != 'resolved'
      AND ${HOURS_SINCE} >= ?`;
  if (opts.maxHoursSince !== null) {
    text += ` AND ${HOURS_SINCE} <= ?`;
    values.push(opts.maxHoursSince);
  }
  if (opts.lineAccountId) {
    text += ' AND f.line_account_id = ?';
    values.push(opts.lineAccountId);
  }
  return { text, values };
}

interface ConversationRow {
  friend_id: string;
  line_user_id: string;
  display_name: string | null;
  line_account_id: string | null;
  line_account_name: string | null;
  last_incoming_at: string;
  hours_since: number;
  last_incoming_preview: string | null;
  last_incoming_type: string | null;
}

async function tagNamesByFriend(friendIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (let i = 0; i < friendIds.length; i += 90) {
    const chunk = friendIds.slice(i, i + 90);
    const rows = await db.all<{ friend_id: string; name: string }>(
      rawSql(
        `SELECT ft.friend_id, t.name FROM friend_tags ft JOIN tags t ON t.id = ft.tag_id WHERE ft.friend_id IN (${chunk.map(() => '?').join(',')})`,
        chunk,
      ),
    );
    for (const row of rows) {
      const list = map.get(row.friend_id);
      if (list) list.push(row.name);
      else map.set(row.friend_id, [row.name]);
    }
  }
  return map;
}

/** 一覧。最後の受信が古い順 */
export async function listConversations(opts: ConversationListOptions) {
  const where = whereClause(opts);
  const rows = await db.all<ConversationRow>(
    rawSql(
      `WITH ${BASE_CTES},
       latest_msg AS (
         SELECT ml.friend_id, ml.content, ml.message_type FROM messages_log ml
          INNER JOIN last_incoming lm ON lm.friend_id = ml.friend_id AND lm.at = ml.created_at
          WHERE ml.direction = 'incoming' AND (ml.source IS NULL OR ml.source != 'postback')
       )
       SELECT f.id AS friend_id, f.line_user_id, f.display_name, f.line_account_id, la.name AS line_account_name,
              li.at AS last_incoming_at, ${HOURS_SINCE} AS hours_since,
              substr(lm.content, 1, 80) AS last_incoming_preview, lm.message_type AS last_incoming_type
         FROM friends f
         LEFT JOIN line_accounts la ON la.id = f.line_account_id
         INNER JOIN last_incoming li ON li.friend_id = f.id
         LEFT JOIN last_human lh ON lh.friend_id = f.id
         LEFT JOIN latest_msg lm ON lm.friend_id = f.id
         LEFT JOIN latest_chat lc ON lc.friend_id = f.id
         ${where.text}
        ORDER BY li.at ASC
        LIMIT ? OFFSET ?`,
      [...where.values, opts.limit, opts.offset],
    ),
  );
  const [count] = await db.all<{ total: number }>(
    rawSql(
      `WITH ${BASE_CTES}
       SELECT COUNT(*) AS total FROM friends f
        INNER JOIN last_incoming li ON li.friend_id = f.id
        LEFT JOIN last_human lh ON lh.friend_id = f.id
        LEFT JOIN latest_chat lc ON lc.friend_id = f.id
        ${where.text}`,
      where.values,
    ),
  );
  const tags = await tagNamesByFriend(rows.map((r) => r.friend_id));
  return {
    total: count?.total ?? 0,
    items: rows.map((r) => ({
      friendId: r.friend_id,
      lineUserId: r.line_user_id,
      displayName: r.display_name,
      lineAccountId: r.line_account_id,
      lineAccountName: r.line_account_name,
      lastIncomingAt: r.last_incoming_at,
      hoursSince: Math.round(r.hours_since * 10) / 10,
      lastIncomingPreview: r.last_incoming_preview,
      lastIncomingType: r.last_incoming_type,
      tags: tags.get(r.friend_id) ?? [],
    })),
  };
}

interface HistoryRow {
  id: string;
  direction: 'incoming' | 'outgoing';
  message_type: string;
  content: string;
  delivery_type: string | null;
  source: string | null;
  broadcast_id: string | null;
  scenario_step_id: string | null;
  created_at: string;
}

/** source が NULL の古い行は、向き・ステップ・配信・delivery_type から推す（既存データの埋め方と同じ） */
function inferSource(m: HistoryRow): string {
  if (m.source) return m.source;
  if (m.direction === 'incoming') return 'user';
  if (m.scenario_step_id) return 'scenario';
  if (m.broadcast_id || m.delivery_type === 'test') return 'broadcast';
  if (m.delivery_type === 'reply') return 'auto_reply';
  return 'manual';
}

/** 1人とのやり取り。`before`（ISO 8601）より前の新しい `limit` 件を古い順に */
export async function getConversation(friendId: string, opts: { limit: number; before: string | null }) {
  const friend = await db.get<{
    id: string;
    line_user_id: string;
    display_name: string | null;
    is_following: number;
    line_account_id: string | null;
    line_account_name: string | null;
  }>(sql`
    SELECT f.id, f.line_user_id, f.display_name, f.is_following, f.line_account_id, la.name AS line_account_name
      FROM friends f LEFT JOIN line_accounts la ON la.id = f.line_account_id WHERE f.id = ${friendId}`);
  if (!friend) throw new ApiError(404, 'friend not found');

  const tags = (
    await db.all<{ name: string }>(sql`SELECT t.name FROM friend_tags ft JOIN tags t ON t.id = ft.tag_id WHERE ft.friend_id = ${friendId}`)
  ).map((r) => r.name);

  // julianday で比べ、秒未満と時差の書き方の違いを吸収する
  const columns = sql.raw('id, direction, message_type, content, delivery_type, source, broadcast_id, scenario_step_id, created_at');
  const rows = opts.before
    ? await db.all<HistoryRow>(sql`
        SELECT ${columns} FROM messages_log
         WHERE friend_id = ${friendId} AND julianday(created_at) < julianday(${opts.before})
         ORDER BY created_at DESC LIMIT ${opts.limit}`)
    : await db.all<HistoryRow>(sql`
        SELECT ${columns} FROM messages_log WHERE friend_id = ${friendId} ORDER BY created_at DESC LIMIT ${opts.limit}`);

  return {
    friend: {
      friendId: friend.id,
      lineUserId: friend.line_user_id,
      displayName: friend.display_name,
      lineAccountId: friend.line_account_id,
      lineAccountName: friend.line_account_name,
      isFollowing: friend.is_following === 1,
      tags,
    },
    messages: rows.reverse().map((m) => ({
      id: m.id,
      direction: m.direction,
      messageType: m.message_type,
      content: m.content,
      deliveryType: m.delivery_type,
      source: inferSource(m),
      broadcastId: m.broadcast_id ?? null,
      scenarioStepId: m.scenario_step_id ?? null,
      createdAt: m.created_at,
    })),
  };
}
