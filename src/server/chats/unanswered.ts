import { db, sql } from 'void/db';
import { keywordMatches } from '../autoreplies/keyword';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 2000;
const AUTO_REPLY_EVIDENCE_WINDOW_MS = 5_000;

export interface UnansweredRow {
  friendId: string;
  displayName: string | null;
  pictureUrl: string | null;
  accountId: string;
  accountName: string;
  lastIncomingAt: string;
  lastManualAt: string | null;
  lastMachineAt: string | null;
  lastIncomingType: string;
  lastIncomingContent: string;
}

export interface UnansweredInboxOptions {
  q?: string;
  account?: string;
  minWaitMinutes?: number;
  page?: number;
  pageSize?: number;
}

export interface UnansweredInboxResult {
  total: number;
  page: number;
  pageSize: number;
  rows: UnansweredRow[];
}

export interface UnansweredCount {
  total: number;
  byAccount: Array<{ accountId: string; accountName: string; count: number }>;
  oldestWaitMinutes: number | null;
}

interface CandidateRow {
  friend_id: string;
  display_name: string | null;
  picture_url: string | null;
  line_account_id: string;
  account_name: string;
  last_incoming: string;
  last_manual: string | null;
  last_machine: string | null;
}

interface IncomingRow {
  friend_id: string;
  message_type: string;
  content: string;
  created_at: string;
}

const CANDIDATES_SQL = sql.raw(`
  WITH agg AS (
    SELECT friend_id,
      MAX(CASE WHEN direction='incoming' AND (source IS NULL OR source != 'postback') THEN created_at END) AS last_incoming,
      MAX(CASE WHEN direction='outgoing' AND source='manual' THEN created_at END) AS last_manual,
      MAX(CASE WHEN direction='outgoing' AND source IN ('auto_reply','automation','automation_backfill','scenario','broadcast')
        THEN created_at END) AS last_machine
    FROM messages_log
    GROUP BY friend_id
  ),
  latest_chat AS (
    SELECT friend_id, status, MAX(created_at) AS created_at FROM chats GROUP BY friend_id
  )
  SELECT f.id AS friend_id, f.display_name, f.picture_url, f.line_account_id,
         COALESCE(la.name, '(未分類)') AS account_name,
         agg.last_incoming, agg.last_manual, agg.last_machine
    FROM friends f
    LEFT JOIN line_accounts la ON la.id = f.line_account_id
    JOIN agg ON agg.friend_id = f.id
    LEFT JOIN latest_chat lc ON lc.friend_id = f.id
   WHERE f.is_following = 1
     AND (la.id IS NULL OR la.is_active = 1)
     AND agg.last_incoming IS NOT NULL
     AND (agg.last_manual IS NULL OR agg.last_manual < agg.last_incoming)
     AND COALESCE(lc.status, 'unread') != 'resolved'
   ORDER BY agg.last_incoming ASC`);

const RECENT_INCOMINGS_SQL = sql.raw(`
  WITH last_manual AS (
    SELECT friend_id, MAX(created_at) AS lm FROM messages_log
     WHERE direction='outgoing' AND source='manual' GROUP BY friend_id
  )
  SELECT ml.friend_id, ml.message_type, ml.content, ml.created_at
    FROM messages_log ml
    LEFT JOIN last_manual lm ON lm.friend_id = ml.friend_id
   WHERE ml.direction='incoming'
     AND (ml.source IS NULL OR ml.source != 'postback')
     AND (lm.lm IS NULL OR ml.created_at > lm.lm)
   ORDER BY ml.friend_id, ml.created_at DESC`);

const RECENT_AUTO_REPLY_OUTGOINGS_SQL = sql.raw(`
  WITH last_manual AS (
    SELECT friend_id, MAX(created_at) AS lm FROM messages_log
     WHERE direction='outgoing' AND source='manual' GROUP BY friend_id
  )
  SELECT ml.friend_id, ml.created_at
    FROM messages_log ml
    LEFT JOIN last_manual lm ON lm.friend_id = ml.friend_id
   WHERE ml.direction='outgoing' AND ml.source='auto_reply' AND ml.delivery_type='reply'
     AND (lm.lm IS NULL OR ml.created_at > lm.lm)
   ORDER BY ml.friend_id, ml.created_at ASC`);

const ACTIVE_AUTO_REPLIES_SQL = sql.raw(`SELECT keyword, match_type FROM auto_replies WHERE is_active = 1`);

function consumeAutoReplyEvidence(incomingAt: string, outgoings: string[]): boolean {
  const inMs = new Date(incomingAt).getTime();
  for (let i = 0; i < outgoings.length; i++) {
    const outMs = new Date(outgoings[i]!).getTime();
    if (outMs >= inMs && outMs - inMs <= AUTO_REPLY_EVIDENCE_WINDOW_MS) {
      outgoings.splice(i, 1);
      return true;
    }
  }
  return false;
}

function groupBy<T extends { friend_id: string }>(rows: T[], keep: Set<string>): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    if (!keep.has(row.friend_id)) continue;
    const list = map.get(row.friend_id);
    if (list) list.push(row);
    else map.set(row.friend_id, [row]);
  }
  return map;
}

export async function listAllUnansweredRows(): Promise<UnansweredRow[]> {
  const candidates = await db.all<CandidateRow>(CANDIDATES_SQL);
  if (candidates.length === 0) return [];
  const ids = new Set(candidates.map((c) => c.friend_id));

  const [incomings, outgoings, rules] = await Promise.all([
    db.all<IncomingRow>(RECENT_INCOMINGS_SQL),
    db.all<{ friend_id: string; created_at: string }>(RECENT_AUTO_REPLY_OUTGOINGS_SQL),
    db.all<{ keyword: string; match_type: string }>(ACTIVE_AUTO_REPLIES_SQL),
  ]);
  const incomingsByFriend = groupBy(incomings, ids);
  const outgoingsByFriend = groupBy(outgoings, ids);

  const rows: UnansweredRow[] = [];
  for (const c of candidates) {
    const remaining = (outgoingsByFriend.get(c.friend_id) ?? []).map((o) => o.created_at);
    const actionable = (incomingsByFriend.get(c.friend_id) ?? []).find((i) => {
      if (consumeAutoReplyEvidence(i.created_at, remaining)) return false;
      if (i.message_type === 'text' && rules.some((r) => keywordMatches({ keyword: r.keyword, matchType: r.match_type }, i.content, { normalizeText: true }))) return false;
      return true;
    });
    if (!actionable) continue;
    rows.push({
      friendId: c.friend_id,
      displayName: c.display_name,
      pictureUrl: c.picture_url,
      accountId: c.line_account_id,
      accountName: c.account_name,
      lastIncomingAt: actionable.created_at,
      lastManualAt: c.last_manual,
      lastMachineAt: c.last_machine,
      lastIncomingType: actionable.message_type,
      lastIncomingContent: actionable.content,
    });
  }
  rows.sort((a, b) => b.lastIncomingAt.localeCompare(a.lastIncomingAt));
  return rows;
}

function applyFilters(rows: UnansweredRow[], opts: UnansweredInboxOptions, now: number): UnansweredRow[] {
  let filtered = rows;
  if (opts.account) filtered = filtered.filter((r) => r.accountId === opts.account);
  if (opts.minWaitMinutes && opts.minWaitMinutes > 0) {
    const cutoff = now - opts.minWaitMinutes * 60_000;
    filtered = filtered.filter((r) => new Date(r.lastIncomingAt).getTime() <= cutoff);
  }
  if (opts.q) {
    const q = opts.q.toLowerCase();
    filtered = filtered.filter((r) => r.displayName?.toLowerCase().includes(q) || r.lastIncomingContent.toLowerCase().includes(q));
  }
  return filtered;
}

export async function computeUnansweredInbox(opts: UnansweredInboxOptions = {}): Promise<UnansweredInboxResult> {
  const page = Math.max(1, Number.isFinite(opts.page) ? opts.page! : 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.isFinite(opts.pageSize) ? opts.pageSize! : DEFAULT_PAGE_SIZE));
  const filtered = applyFilters(await listAllUnansweredRows(), opts, Date.now());
  const offset = (page - 1) * pageSize;
  return { total: filtered.length, page, pageSize, rows: filtered.slice(offset, offset + pageSize) };
}

export async function countUnanswered(now: Date = new Date()): Promise<UnansweredCount> {
  const rows = await listAllUnansweredRows();
  const byAccount = new Map<string, { accountName: string; count: number }>();
  let oldest: string | null = null;
  for (const r of rows) {
    const key = r.accountId ?? '__unassigned__';
    const entry = byAccount.get(key);
    if (entry) entry.count++;
    else byAccount.set(key, { accountName: r.accountName, count: 1 });
    if (oldest === null || r.lastIncomingAt < oldest) oldest = r.lastIncomingAt;
  }
  return {
    total: rows.length,
    byAccount: [...byAccount.entries()]
      .map(([accountId, v]) => ({ accountId, accountName: v.accountName, count: v.count }))
      .sort((a, b) => b.count - a.count),
    oldestWaitMinutes: oldest === null ? null : Math.max(0, Math.floor((now.getTime() - new Date(oldest).getTime()) / 60_000)),
  };
}
