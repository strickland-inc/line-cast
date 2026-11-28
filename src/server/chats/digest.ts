// `GET /api/inbox/activity-digest`。
// 直近 N 時間の新しい友だち、受信、フォームの回答、予約、イベント予約と、未返信のまとめ。
import { db, sql } from 'void/db';
import { computeUnansweredInbox } from './unanswered';

export const DEFAULT_DIGEST_HOURS = 3;
export const MAX_DIGEST_HOURS = 24 * 7;
const CATEGORY_LIMIT = 500;

/** query の hours を読む。無ければ 3、整数の 1〜168 でなければ null */
export function parseDigestHours(value: string | undefined): number | null {
  if (value === undefined || value === '') return DEFAULT_DIGEST_HOURS;
  if (!/^\d+$/.test(value)) return null;
  const hours = Number(value);
  return Number.isSafeInteger(hours) && hours >= 1 && hours <= MAX_DIGEST_HOURS ? hours : null;
}

/**
 * JST の列を UTC の julianday にする SQL。時差の付いた値（アプリが書く `…+09:00`）はそのまま、
 * 付いていない値（DB の既定の JST の素の文字列）は `+09:00` を足して読む。
 * 素の文字列のまま比べると、`+09:00` 付きの受信とフォームの回答が 9 時間ずれて数えられない。
 */
function jstColumnAsUtc(column: string) {
  return sql.raw(
    `julianday(CASE WHEN ${column} LIKE '%Z' OR ${column} GLOB '*[+-][0-9][0-9]:[0-9][0-9]' THEN ${column} ELSE ${column} || '+09:00' END)`,
  );
}

/** JST で書かれた時刻を UTC の ISO にする。時差の無い文字列は JST とみなす */
function normalizeJst(value: string): string {
  const parsed = /Z$|[+-]\d{2}:\d{2}$/.test(value) ? new Date(value) : new Date(`${value.replace(' ', 'T')}+09:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

function normalizeUtc(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

function parseObject(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function account(row: { line_account_id: string | null; account_name: string | null }) {
  return { accountId: row.line_account_id, accountName: row.account_name ?? '(未分類)' };
}

function take<T>(rows: T[]): { items: T[]; truncated: boolean } {
  return { items: rows.slice(0, CATEGORY_LIMIT), truncated: rows.length > CATEGORY_LIMIT };
}

type AccountCols = { line_account_id: string | null; account_name: string | null };

export async function getActivityDigest(options: { hours?: number; now?: Date } = {}) {
  const hours = options.hours ?? DEFAULT_DIGEST_HOURS;
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - hours * 3_600_000);
  const sinceUtc = since.toISOString();
  const limit = CATEGORY_LIMIT + 1;

  const [friendRows, messageRows, formRows, bookingRows, eventRows, unanswered] = await Promise.all([
    db.all<AccountCols & { id: string; display_name: string | null; created_at: string }>(sql`
      SELECT f.id, f.display_name, f.line_account_id, la.name AS account_name, f.created_at
        FROM friends f LEFT JOIN line_accounts la ON la.id = f.line_account_id
       WHERE ${jstColumnAsUtc('f.created_at')} >= julianday(${sinceUtc})
       ORDER BY f.created_at DESC LIMIT ${limit}`),
    db.all<
      AccountCols & {
        id: string;
        friend_id: string;
        display_name: string | null;
        message_type: string;
        content: string;
        source: string | null;
        created_at: string;
      }
    >(sql`
      SELECT ml.id, ml.friend_id, f.display_name,
             COALESCE(ml.line_account_id, f.line_account_id) AS line_account_id,
             la.name AS account_name, ml.message_type, ml.content, ml.source, ml.created_at
        FROM messages_log ml
        INNER JOIN friends f ON f.id = ml.friend_id
        LEFT JOIN line_accounts la ON la.id = COALESCE(ml.line_account_id, f.line_account_id)
       WHERE ml.direction = 'incoming' AND ${jstColumnAsUtc('ml.created_at')} >= julianday(${sinceUtc})
       ORDER BY ml.created_at DESC LIMIT ${limit}`),
    db.all<
      AccountCols & {
        id: string;
        form_id: string;
        form_name: string;
        friend_id: string | null;
        display_name: string | null;
        data: string;
        created_at: string;
      }
    >(sql`
      SELECT fs.id, fs.form_id, fm.name AS form_name, fs.friend_id, f.display_name, f.line_account_id,
             la.name AS account_name, fs.data, fs.created_at
        FROM form_submissions fs
        INNER JOIN forms fm ON fm.id = fs.form_id
        LEFT JOIN friends f ON f.id = fs.friend_id
        LEFT JOIN line_accounts la ON la.id = f.line_account_id
       WHERE ${jstColumnAsUtc('fs.created_at')} >= julianday(${sinceUtc})
       ORDER BY fs.created_at DESC LIMIT ${limit}`),
    db.all<
      AccountCols & {
        id: string;
        friend_id: string;
        display_name: string | null;
        menu_name: string;
        staff_name: string;
        starts_at: string;
        status: string;
        customer_note: string | null;
        requested_at: string;
      }
    >(sql`
      SELECT b.id, b.friend_id, f.display_name, b.line_account_id, la.name AS account_name,
             m.name AS menu_name, s.display_name AS staff_name, b.starts_at, b.status, b.customer_note, b.requested_at
        FROM bookings b
        INNER JOIN menus m ON m.id = b.menu_id
        INNER JOIN staff s ON s.id = b.staff_id
        LEFT JOIN friends f ON f.id = b.friend_id
        LEFT JOIN line_accounts la ON la.id = b.line_account_id
       WHERE julianday(b.requested_at) >= julianday(${sinceUtc})
       ORDER BY b.requested_at DESC LIMIT ${limit}`),
    db.all<
      AccountCols & {
        id: string;
        friend_id: string;
        display_name: string | null;
        event_name: string;
        starts_at: string;
        status: string;
        customer_note: string | null;
        requested_at: string;
      }
    >(sql`
      SELECT b.id, b.friend_id, f.display_name, b.line_account_id, la.name AS account_name,
             e.name AS event_name, es.starts_at, b.status, b.customer_note, b.requested_at
        FROM event_bookings b
        INNER JOIN events e ON e.id = b.event_id
        INNER JOIN event_slots es ON es.id = b.slot_id
        LEFT JOIN friends f ON f.id = b.friend_id
        LEFT JOIN line_accounts la ON la.id = b.line_account_id
       WHERE julianday(b.requested_at) >= julianday(${sinceUtc})
       ORDER BY b.requested_at DESC LIMIT ${limit}`),
    computeUnansweredInbox({ page: 1, pageSize: 2000 }),
  ]);

  const friends = take(
    friendRows.map((r) => ({ id: r.id, displayName: r.display_name, ...account(r), occurredAt: normalizeJst(r.created_at) })),
  );
  const incomingMessages = take(
    messageRows.map((r) => ({
      id: r.id,
      friendId: r.friend_id,
      displayName: r.display_name,
      ...account(r),
      messageType: r.message_type,
      content: r.content,
      source: r.source,
      occurredAt: normalizeJst(r.created_at),
    })),
  );
  const formSubmissions = take(
    formRows.map((r) => ({
      id: r.id,
      formId: r.form_id,
      formName: r.form_name,
      friendId: r.friend_id,
      displayName: r.display_name,
      ...account(r),
      data: parseObject(r.data),
      occurredAt: normalizeJst(r.created_at),
    })),
  );
  const bookingRequests = take(
    bookingRows.map((r) => ({
      id: r.id,
      friendId: r.friend_id,
      displayName: r.display_name,
      ...account(r),
      menuName: r.menu_name,
      staffName: r.staff_name,
      startsAt: normalizeUtc(r.starts_at),
      status: r.status,
      customerNote: r.customer_note,
      occurredAt: normalizeUtc(r.requested_at),
    })),
  );
  const eventBookingRequests = take(
    eventRows.map((r) => ({
      id: r.id,
      friendId: r.friend_id,
      displayName: r.display_name,
      ...account(r),
      eventName: r.event_name,
      startsAt: normalizeUtc(r.starts_at),
      status: r.status,
      customerNote: r.customer_note,
      occurredAt: normalizeUtc(r.requested_at),
    })),
  );

  const groups = [friends.items, incomingMessages.items, formSubmissions.items, bookingRequests.items, eventBookingRequests.items];
  const byAccount = new Map<string, { accountId: string | null; accountName: string; count: number }>();
  for (const item of groups.flat()) {
    const key = item.accountId ?? '__unassigned__';
    const entry = byAccount.get(key);
    if (entry) entry.count++;
    else byAccount.set(key, { accountId: item.accountId, accountName: item.accountName, count: 1 });
  }

  const unansweredByAccount = new Map<string, { accountId: string; accountName: string; count: number }>();
  let oldest: string | null = null;
  for (const row of unanswered.rows) {
    const entry = unansweredByAccount.get(row.accountId);
    if (entry) entry.count++;
    else unansweredByAccount.set(row.accountId, { accountId: row.accountId, accountName: row.accountName, count: 1 });
    if (oldest === null || row.lastIncomingAt < oldest) oldest = row.lastIncomingAt;
  }

  return {
    generatedAt: now.toISOString(),
    window: { hours, since: sinceUtc, until: now.toISOString() },
    summary: {
      totalNewActions: groups.reduce((sum, g) => sum + g.length, 0),
      newFriends: friends.items.length,
      incomingMessages: incomingMessages.items.length,
      formSubmissions: formSubmissions.items.length,
      bookingRequests: bookingRequests.items.length,
      eventBookingRequests: eventBookingRequests.items.length,
      unansweredTotal: unanswered.total,
      newActionsByAccount: [...byAccount.values()].sort((a, b) => b.count - a.count),
    },
    newActions: { friends, incomingMessages, formSubmissions, bookingRequests, eventBookingRequests },
    unanswered: {
      total: unanswered.total,
      rows: unanswered.rows,
      truncated: unanswered.rows.length < unanswered.total,
      byAccount: [...unansweredByAccount.values()].sort((a, b) => b.count - a.count),
      oldestWaitMinutes:
        oldest === null ? null : Math.max(0, Math.floor((now.getTime() - new Date(oldest).getTime()) / 60_000)),
    },
  };
}
