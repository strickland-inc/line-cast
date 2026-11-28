// 運用・調査用の `/api/admin/*`。
// owner・admin に限る（ルートで requireRole）。
// 応答のキーは snake_case が混じるが、line-harness-oss と同じ形（既存のスクリプトが読む）。
import { db } from 'void/db';
import { env } from 'void/env';
import { z } from 'zod';
import { ApiError } from '../http';
import { LineApiError, LineClient } from '../line';
import { rawSql } from '../mileage/raw';
import { jstNow, toJstString } from '../time';
import { identityKeySql } from '../users/identity';
import { changes } from './tag-admin';

const IDENT = identityKeySql('f');

/** `?name=` の整数。無いか数でなければ既定値（NaN を通さず既定値にする） */
function intQuery(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

async function accountNames(): Promise<Map<string, string>> {
  const rows = await db.all<{ id: string; name: string }>(rawSql('SELECT id, name FROM line_accounts'));
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ─── プロフィールの取り直し ──────────────────────────────────────────────────

const PROFILE_CONCURRENCY = 50;

export interface RefreshProfilesInput {
  offset?: string;
  limit?: string;
  accountId?: string;
}

/**
 * フォロー中の友だちのプロフィールを LINE から取り直す（ORDER BY id の offset・limit で1バッチ）。
 * トークンは友だちのアカウントのもの、無ければ env の LINE_CHANNEL_ACCESS_TOKEN。50 並列。
 */
export async function refreshProfiles(input: RefreshProfilesInput) {
  const offset = Number.parseInt(input.offset ?? '0', 10);
  if (!Number.isFinite(offset) || offset < 0) throw new ApiError(400, 'invalid offset');
  // limit が 0 以下や数でないと、呼び出し側が hasMore=true のまま回り続けるので 1〜500 に寄せる
  const limit = Math.min(Math.max(intQuery(input.limit, 100), 1), 500);
  const accountId = input.accountId || null;

  const rows = await db.all<{ id: string; line_user_id: string; channel_access_token: string | null }>(
    rawSql(
      `SELECT f.id, f.line_user_id, a.channel_access_token
         FROM friends f
         LEFT JOIN line_accounts a ON a.id = f.line_account_id
        WHERE f.is_following = 1
          AND f.line_user_id IS NOT NULL
          ${accountId ? 'AND f.line_account_id = ?' : ''}
        ORDER BY f.id
        LIMIT ? OFFSET ?`,
      accountId ? [accountId, limit, offset] : [limit, offset],
    ),
  );

  let processed = 0;
  let updated = 0;
  let notFound = 0;
  let otherErrors = 0;
  const clients = new Map<string, LineClient>();
  const clientFor = (token: string) => {
    let client = clients.get(token);
    if (!client) clients.set(token, (client = new LineClient(token)));
    return client;
  };

  for (let i = 0; i < rows.length; i += PROFILE_CONCURRENCY) {
    await Promise.all(
      rows.slice(i, i + PROFILE_CONCURRENCY).map(async (row) => {
        try {
          const profile = await clientFor(row.channel_access_token ?? env.LINE_CHANNEL_ACCESS_TOKEN).getProfile(row.line_user_id);
          await db.run(
            rawSql('UPDATE friends SET display_name = ?, picture_url = ?, status_message = ?, updated_at = ? WHERE id = ?', [
              profile.displayName ?? null,
              profile.pictureUrl ?? null,
              profile.statusMessage ?? null,
              jstNow(),
              row.id,
            ]),
          );
          updated += 1;
        } catch (error) {
          if (error instanceof LineApiError && (error.status === 404 || error.status === 403)) {
            notFound += 1;
          } else {
            otherErrors += 1;
            console.error(`refresh-profile failed friend=${row.id}:`, error instanceof Error ? error.message : error);
          }
        } finally {
          processed += 1;
        }
      }),
    );
  }

  const hasMore = rows.length === limit;
  return { offset, limit, processed, updated, notFound, otherErrors, hasMore, nextOffset: hasMore ? offset + limit : null };
}

// ─── 一斉配信を draft に戻す ────────────────────────────────────────────────

/**
 * 送れなかった一斉配信を draft に戻す。送信の痕跡（success_count、sent_at、line_request_id、
 * aggregation_unit）か messages_log の行があれば 409 で断る（重複配信を防ぐ）。
 */
export async function resetBroadcastToDraft(id: string) {
  const broadcast = await db.get<{
    success_count: number;
    sent_at: string | null;
    line_request_id: string | null;
    aggregation_unit: string | null;
  }>(rawSql('SELECT success_count, sent_at, line_request_id, aggregation_unit FROM broadcasts WHERE id = ?', [id]));
  if (!broadcast) throw new ApiError(404, 'broadcast not found');
  if (
    broadcast.success_count > 0 ||
    broadcast.sent_at !== null ||
    broadcast.line_request_id !== null ||
    broadcast.aggregation_unit !== null
  ) {
    throw new ApiError(
      409,
      'broadcast has send markers (success_count/sent_at/line_request_id/aggregation_unit) — refusing to reset',
    );
  }
  const logged = await db.get<{ cnt: number }>(rawSql('SELECT COUNT(*) AS cnt FROM messages_log WHERE broadcast_id = ?', [id]));
  const count = Number(logged?.cnt ?? 0);
  if (count > 0) {
    throw new ApiError(409, `messages_log has ${count} entries — refusing to reset (would lose send trace)`);
  }
  const result = await db.run(
    rawSql(
      `UPDATE broadcasts
          SET status = 'draft', batch_offset = 0, total_count = 0, failed_account_ids = NULL,
              dedup_progress = NULL, success_count = 0, sent_at = NULL, batch_lock_at = NULL,
              line_request_id = NULL
        WHERE id = ?`,
      [id],
    ),
  );
  return { id, changes: changes(result) };
}

// ─── タグと配信の重なりの調査 ───────────────────────────────────────────────

/** D1 は 1 文の bind が 100 個まで */
const MAX_TAG_NAMES = 90;

export const tagLeakBody = z.object(
  { tagsA: z.unknown().optional(), tagsB: z.unknown().optional() },
  { error: 'tagsA/tagsB must be string arrays' },
);

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/** 2組のタグの友だちのうち、同一人物（画像 URL のトークンなど）が両方にいる数 */
export async function tagLeakCheck(body: z.infer<typeof tagLeakBody>) {
  const { tagsA, tagsB } = body;
  if (!stringArray(tagsA) || !stringArray(tagsB)) throw new ApiError(400, 'tagsA/tagsB must be string arrays');
  // 空の配列は `IN ()` の SQL エラーになる
  if (tagsA.length === 0 || tagsB.length === 0) throw new ApiError(400, 'tagsA/tagsB must not be empty');
  if (tagsA.length + tagsB.length > MAX_TAG_NAMES) throw new ApiError(400, `tagsA/tagsB must have at most ${MAX_TAG_NAMES} names in total`);
  const identSet = (names: string[]) => `
    SELECT DISTINCT ${IDENT} AS ident_key
      FROM friends f
      JOIN friend_tags ft ON ft.friend_id = f.id
      JOIN tags t ON t.id = ft.tag_id
     WHERE t.name IN (${names.map(() => '?').join(',')}) AND f.is_following = 1`;
  const row = await db.get<{ unique_a: number; unique_b: number; leaked: number }>(
    rawSql(
      `WITH a AS (${identSet(tagsA)}), b AS (${identSet(tagsB)})
       SELECT (SELECT COUNT(*) FROM a) AS unique_a,
              (SELECT COUNT(*) FROM b) AS unique_b,
              (SELECT COUNT(*) FROM a WHERE ident_key IN (SELECT ident_key FROM b)) AS leaked`,
      [...tagsA, ...tagsB],
    ),
  );
  return { unique_a: Number(row?.unique_a ?? 0), unique_b: Number(row?.unique_b ?? 0), leaked: Number(row?.leaked ?? 0) };
}

const CONTENT_REQUIRED = 'tagName + contentSubstring required';

export const tagContentBody = z.object(
  { tagName: z.unknown().optional(), contentSubstring: z.unknown().optional() },
  { error: CONTENT_REQUIRED },
);

/**
 * tagName と contentSubstring を確かめる。欠けると `%undefined%` で探してしまい、
 * 削除の経路では関係の無い行を外しうるので 400 にする。
 */
function requireTagContent(body: z.infer<typeof tagContentBody>): { tagName: string; pattern: string } {
  const { tagName, contentSubstring } = body;
  if (typeof tagName !== 'string' || typeof contentSubstring !== 'string' || !contentSubstring) {
    throw new ApiError(400, CONTENT_REQUIRED);
  }
  return { tagName, pattern: `%${contentSubstring}%` };
}

const RECEIVED_CTE = `
  received AS (
    SELECT DISTINCT f.id AS friend_id, ${IDENT} AS ident_key
      FROM friends f
      JOIN messages_log ml ON ml.friend_id = f.id
     WHERE ml.direction = 'outgoing' AND ml.content LIKE ?
  )`;

/** タグの友だちのうち、その文字列を含む送信を受けた人数（同じ行、同一人物の別の行） */
export async function contentLeakCheck(body: z.infer<typeof tagContentBody>) {
  const { tagName, pattern } = requireTagContent(body);
  const row = await db.get<{ unique_in_tag: number; same_friend_overlap: number; person_overlap: number }>(
    rawSql(
      `WITH tag_friends AS (
         SELECT f.id AS friend_id, ${IDENT} AS ident_key
           FROM friends f
           JOIN friend_tags ft ON ft.friend_id = f.id
           JOIN tags t ON t.id = ft.tag_id
          WHERE t.name = ? AND f.is_following = 1
       ), ${RECEIVED_CTE}
       SELECT (SELECT COUNT(DISTINCT ident_key) FROM tag_friends) AS unique_in_tag,
              (SELECT COUNT(DISTINCT ident_key) FROM tag_friends
                WHERE friend_id IN (SELECT friend_id FROM received)) AS same_friend_overlap,
              (SELECT COUNT(DISTINCT ident_key) FROM tag_friends
                WHERE ident_key IN (SELECT ident_key FROM received)) AS person_overlap`,
      [tagName, pattern],
    ),
  );
  return {
    unique_in_tag: Number(row?.unique_in_tag ?? 0),
    same_friend_overlap: Number(row?.same_friend_overlap ?? 0),
    person_overlap: Number(row?.person_overlap ?? 0),
  };
}

/** アカウント別・人物別の到達状況と、タグの残りへ送ったときの重なり */
export async function broadcastCoverage(body: z.infer<typeof tagContentBody>) {
  const { tagName, pattern } = requireTagContent(body);
  const perAccount = await db.all<{ account_id: string; account_name: string; friends_total: number; friends_received: number }>(
    rawSql(
      `SELECT la.id AS account_id, la.name AS account_name,
              COUNT(DISTINCT f.id) AS friends_total,
              COUNT(DISTINCT CASE WHEN ml.id IS NOT NULL THEN f.id ELSE NULL END) AS friends_received
         FROM line_accounts la
         LEFT JOIN friends f ON f.line_account_id = la.id AND f.is_following = 1
         LEFT JOIN messages_log ml ON ml.friend_id = f.id AND ml.direction = 'outgoing' AND ml.content LIKE ?
        WHERE la.is_active = 1
        GROUP BY la.id, la.name
        ORDER BY friends_total DESC`,
      [pattern],
    ),
  );
  const person = await db.get<{ unique_total: number; unique_received: number; unique_not_received: number }>(
    rawSql(
      `WITH all_following AS (
         SELECT f.id, f.line_account_id, ${IDENT} AS ident_key
           FROM friends f
           JOIN line_accounts la ON la.id = f.line_account_id
          WHERE f.is_following = 1 AND la.is_active = 1
       ), ${RECEIVED_CTE}
       SELECT (SELECT COUNT(DISTINCT ident_key) FROM all_following) AS unique_total,
              (SELECT COUNT(DISTINCT ident_key) FROM received) AS unique_received,
              (SELECT COUNT(DISTINCT ident_key) FROM all_following
                WHERE ident_key NOT IN (SELECT ident_key FROM received)) AS unique_not_received`,
      [pattern],
    ),
  );
  const tagLeakBreakdown = await db.all<{
    account_id: string;
    account_name: string;
    rest_unique: number;
    same_friend_dup: number;
    person_dup: number;
  }>(
    rawSql(
      `WITH tag_friends AS (
         SELECT f.id AS friend_id, f.line_account_id, ${IDENT} AS ident_key
           FROM friends f
           JOIN friend_tags ft ON ft.friend_id = f.id
           JOIN tags t ON t.id = ft.tag_id
          WHERE t.name = ? AND f.is_following = 1
       ), ${RECEIVED_CTE}
       SELECT tf.line_account_id AS account_id, la.name AS account_name,
              COUNT(DISTINCT tf.ident_key) AS rest_unique,
              COUNT(DISTINCT CASE WHEN tf.friend_id IN (SELECT friend_id FROM received) THEN tf.ident_key ELSE NULL END) AS same_friend_dup,
              COUNT(DISTINCT CASE WHEN tf.ident_key IN (SELECT ident_key FROM received) THEN tf.ident_key ELSE NULL END) AS person_dup
         FROM tag_friends tf
         JOIN line_accounts la ON la.id = tf.line_account_id
        GROUP BY tf.line_account_id, la.name
        ORDER BY rest_unique DESC`,
      [tagName, pattern],
    ),
  );
  return { perAccount, person: person ?? null, tagLeakBreakdown };
}

/**
 * その文字列を既に受け取った人物（別アカウントの同一人物を含む）を、タグから外す。
 * イベントバスは発火しない（運用で配信対象を絞るための一括削除）。
 */
export async function removeContentDupsFromTag(body: z.infer<typeof tagContentBody>) {
  const { tagName, pattern } = requireTagContent(body);
  const result = await db.run(
    rawSql(
      `DELETE FROM friend_tags
        WHERE tag_id = (SELECT id FROM tags WHERE name = ?)
          AND friend_id IN (
            WITH received_idents AS (
              SELECT DISTINCT ${IDENT} AS ident_key
                FROM friends f
                JOIN messages_log ml ON ml.friend_id = f.id
               WHERE ml.direction = 'outgoing' AND ml.content LIKE ?
            )
            SELECT f.id FROM friends f WHERE ${IDENT} IN (SELECT ident_key FROM received_idents)
          )`,
      [tagName, pattern],
    ),
  );
  return { tagName, removedRows: changes(result) };
}

// ─── 統計とデバッグ ─────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000;

/**
 * アカウント別の自動応答の発火数。`sinceDate` は JST で計算する（形は `…+09:00`）。
 * UTC の時刻に `+09:00` を付けると 9 時間ずれる。
 */
export async function autoReplyStats(daysRaw: string | undefined, now = new Date()) {
  const parsed = intQuery(daysRaw, 30);
  // 数でない値は Invalid Date になり 500 になるので既定値にする
  const days = parsed > 0 ? parsed : 30;
  const sinceDate = toJstString(new Date(now.getTime() - days * DAY_MS));
  const incoming = await db.all<{ account_id: string | null; keyword: string; incoming_count: number }>(
    rawSql(
      `SELECT f.line_account_id AS account_id, ml.content AS keyword, COUNT(*) AS incoming_count
         FROM messages_log ml
         JOIN friends f ON f.id = ml.friend_id
        WHERE ml.direction = 'incoming'
          AND ml.message_type = 'text'
          AND ml.created_at >= ?
          AND ml.content IN (SELECT keyword FROM auto_replies WHERE is_active = 1)
        GROUP BY f.line_account_id, ml.content
        ORDER BY incoming_count DESC`,
      [sinceDate],
    ),
  );
  const outgoing = await db.all<{ account_id: string | null; source: string; outgoing_count: number }>(
    rawSql(
      `SELECT line_account_id AS account_id, source, COUNT(*) AS outgoing_count
         FROM messages_log
        WHERE direction = 'outgoing'
          AND source IN ('auto_reply', 'automation', 'automation_backfill')
          AND created_at >= ?
        GROUP BY line_account_id, source`,
      [sinceDate],
    ),
  );
  const names = await accountNames();
  return {
    sinceDate,
    days,
    incomingByAccount: incoming.map((r) => ({
      accountId: r.account_id,
      accountName: r.account_id ? (names.get(r.account_id) ?? null) : '(null)',
      keyword: r.keyword,
      incomingCount: Number(r.incoming_count),
    })),
    outgoingByAccount: outgoing.map((r) => ({
      accountId: r.account_id,
      accountName: r.account_id ? (names.get(r.account_id) ?? null) : '(null/legacy)',
      source: r.source,
      outgoingCount: Number(r.outgoing_count),
    })),
  };
}

/** 直近のメッセージ（新しい順、既定 20、上限 100。テスト配信も含む） */
export async function recentMessages(limitRaw: string | undefined) {
  const limit = Math.min(Math.max(intQuery(limitRaw, 20), 1), 100);
  const rows = await db.all<{
    id: string;
    direction: string;
    message_type: string;
    source: string | null;
    line_account_id: string | null;
    broadcast_id: string | null;
    scenario_step_id: string | null;
    preview: string;
    created_at: string;
    display_name: string | null;
    friend_id: string | null;
  }>(
    rawSql(
      `SELECT ml.id, ml.direction, ml.message_type, ml.source, ml.line_account_id,
              ml.broadcast_id, ml.scenario_step_id, SUBSTR(ml.content, 1, 80) AS preview, ml.created_at,
              f.display_name, f.id AS friend_id
         FROM messages_log ml
         LEFT JOIN friends f ON f.id = ml.friend_id
        ORDER BY ml.created_at DESC
        LIMIT ?`,
      [limit],
    ),
  );
  const names = await accountNames();
  return rows.map((r) => ({
    id: r.id,
    direction: r.direction,
    messageType: r.message_type,
    source: r.source,
    broadcastId: r.broadcast_id ?? null,
    scenarioStepId: r.scenario_step_id ?? null,
    accountId: r.line_account_id,
    accountName: r.line_account_id ? (names.get(r.line_account_id) ?? null) : '(null)',
    friendName: r.display_name,
    friendId: r.friend_id,
    preview: r.preview,
    createdAt: r.created_at,
  }));
}

/** 自動化ルールの要約（アカウント、種類の順） */
export async function automationsSummary() {
  const rows = await db.all<{
    id: string;
    name: string;
    event_type: string;
    line_account_id: string | null;
    is_active: number;
    conditions: string;
    actions_preview: string;
  }>(
    rawSql(
      `SELECT id, name, event_type, line_account_id, is_active, conditions, SUBSTR(actions, 1, 80) AS actions_preview
         FROM automations ORDER BY line_account_id, event_type`,
    ),
  );
  const names = await accountNames();
  return rows.map((r) => {
    let conditions: Record<string, unknown> = {};
    try {
      conditions = JSON.parse(r.conditions) as Record<string, unknown>;
    } catch {
      // 壊れた条件は空として扱う
    }
    return {
      id: r.id,
      name: r.name,
      eventType: r.event_type,
      accountId: r.line_account_id,
      accountName: r.line_account_id ? (names.get(r.line_account_id) ?? null) : '(全アカ)',
      isActive: Boolean(r.is_active),
      keyword: conditions?.keyword ?? conditions?.keyword_exact ?? null,
      actionsPreview: r.actions_preview,
    };
  });
}

/** 友だち1件の生の値。見つからなくても friend:null で返す */
export async function friendDebug(id: string) {
  const friend = await db.get<{
    id: string;
    display_name: string | null;
    line_user_id: string;
    line_account_id: string | null;
    is_following: number;
    user_id: string | null;
  }>(rawSql('SELECT id, display_name, line_user_id, line_account_id, is_following, user_id FROM friends WHERE id = ?', [id]));
  const names = await accountNames();
  const accountId = friend?.line_account_id;
  return { friend: friend ?? null, accountName: accountId ? (names.get(accountId) ?? null) : null };
}
