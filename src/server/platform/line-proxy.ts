// LINE Messaging API 互換のプロキシ `/line-api/*`（api.line.me）と `/line-api-data/*`（api-data.line.me）。
// 外部のエージェントやスクリプトがベース URL を差し替えるだけで使え、送信を messages_log に残す。
//
// - 下の許可リストの method とパスだけを通す。外れたものは 404 `{message:'Not found'}`（リストに無い操作の存在を見せない）
// - アカウントの設定を変える操作は、harness の API キーで呼んだときは owner だけ（403）。
//   チャネルアクセストークンで呼んだ人はトークンを持っている＝LINE を直接呼べるので、役割は問わない
// - 転送するパスは %デコードして検査した形にする。ID の区切りは英数字と `-` `_` だけを通すので、`%2F` や `..` は届かない
//
// 許可リスト（ID は英数字と `-` `_`）:
// | 先         | method          | パス                                                            | 役割  |
// |------------|-----------------|-----------------------------------------------------------------|-------|
// | api        | POST            | /v2/bot/message/{push,multicast,broadcast,narrowcast,reply}     | 全員  |
// | api        | POST            | /v2/bot/message/validate/{push,multicast,broadcast,narrowcast,reply} | 全員 |
// | api        | GET             | /v2/bot/message/progress/narrowcast                             | 全員  |
// | api        | GET             | /v2/bot/message/quota、/v2/bot/message/quota/consumption        | 全員  |
// | api        | GET             | /v2/bot/message/delivery/{reply,push,multicast,broadcast}       | 全員  |
// | api        | GET             | /v2/bot/message/aggregation/{info,list}                         | 全員  |
// | api        | GET             | /v2/bot/info、/v2/bot/profile/{userId}、/v2/bot/followers/ids   | 全員  |
// | api        | GET             | /v2/bot/insight/{message/delivery,followers,demographic,message/event,message/event/aggregation} | 全員 |
// | api        | GET             | /v2/bot/group/{id}/{summary,members/count,members/ids,member/{userId}}、room も同じ（summary を除く） | 全員 |
// | api        | POST            | /v2/bot/chat/loading/start、/v2/bot/chat/markAsRead             | 全員  |
// | api        | GET・POST       | /v2/bot/richmenu/list、/v2/bot/richmenu、/v2/bot/richmenu/validate | 全員 |
// | api        | GET・DELETE     | /v2/bot/richmenu/{richMenuId}                                   | 全員  |
// | api        | POST・GET       | /v2/bot/richmenu/batch、/v2/bot/richmenu/validate/batch、/v2/bot/richmenu/progress/batch | 全員 |
// | api        | POST            | /v2/bot/richmenu/bulk/{link,unlink}                             | 全員  |
// | api        | GET・POST       | /v2/bot/richmenu/alias/list、/v2/bot/richmenu/alias             | 全員  |
// | api        | GET・POST・DELETE | /v2/bot/richmenu/alias/{aliasId}                              | 全員  |
// | api        | GET・DELETE     | /v2/bot/user/{userId}/richmenu（userId=all は全員の既定）        | 全員  |
// | api        | POST            | /v2/bot/user/{userId}/richmenu/{richMenuId}                     | 全員  |
// | api        | GET             | /v2/bot/channel/webhook/endpoint                                | 全員  |
// | api        | PUT             | /v2/bot/channel/webhook/endpoint                                | owner |
// | api        | POST            | /v2/bot/channel/webhook/test                                    | owner |
// | data       | GET             | /v2/bot/message/{messageId}/content{,/preview,/transcoding}     | 全員  |
// | data       | GET・POST       | /v2/bot/richmenu/{richMenuId}/content                           | 全員  |
import { chats, friends, lineAccounts, messagesLog } from '@schema';
import type { Context } from 'hono';
import { count, db, eq, inArray } from 'void/db';
import { env } from 'void/env';
import { authenticateApiToken } from '../auth/session';
import { readBearerToken } from '../auth/cookies';
import type { AuthenticatedStaff } from '../auth/types';
import { LineClient } from '../line/client';
import { LINE_MONTHLY_LIMIT_MESSAGE } from '../line/errors';
import { forwardToLine, type LineProxyHost } from '../line/proxy';
import { followersForBroadcastLog, messageToLogPayload } from '../line/send';
import type { Message } from '../line/types';
import { jstNow } from '../time';
import { countFollowersForAllTarget, getQuotaUsage, quotaConfig, quotaEnabled, wouldExceedMonthlyQuota } from './quota';
import {
  allTargetGuardAudience,
  getLinePlanQuotaShortfall,
  notifyQuotaAlert,
  readPlanQuotaSnapshot,
  type PlanQuotaShortfall,
} from './quota-alert';

// ─── 許可リスト ──────────────────────────────────────────────────────────────

type Requirement = 'any' | 'owner';

interface AllowRule {
  host: LineProxyHost;
  methods: readonly string[];
  path: RegExp;
  role: Requirement;
}

const ID = '[A-Za-z0-9_-]+';
const SENDS = '(?:push|multicast|broadcast|narrowcast|reply)';

const rule = (host: LineProxyHost, methods: string[], path: string, role: Requirement = 'any'): AllowRule => ({
  host,
  methods,
  path: new RegExp(`^${path}$`),
  role,
});

export const LINE_PROXY_ALLOWLIST: readonly AllowRule[] = [
  rule('api', ['POST'], `/v2/bot/message/${SENDS}`),
  rule('api', ['POST'], `/v2/bot/message/validate/${SENDS}`),
  rule('api', ['GET'], '/v2/bot/message/progress/narrowcast'),
  rule('api', ['GET'], '/v2/bot/message/quota(?:/consumption)?'),
  rule('api', ['GET'], '/v2/bot/message/delivery/(?:reply|push|multicast|broadcast)'),
  rule('api', ['GET'], '/v2/bot/message/aggregation/(?:info|list)'),
  rule('api', ['GET'], '/v2/bot/info'),
  rule('api', ['GET'], `/v2/bot/profile/${ID}`),
  rule('api', ['GET'], '/v2/bot/followers/ids'),
  rule('api', ['GET'], '/v2/bot/insight/(?:message/delivery|followers|demographic|message/event|message/event/aggregation)'),
  rule('api', ['GET'], `/v2/bot/group/${ID}/(?:summary|members/count|members/ids|member/${ID})`),
  rule('api', ['GET'], `/v2/bot/room/${ID}/(?:members/count|members/ids|member/${ID})`),
  rule('api', ['POST'], '/v2/bot/chat/(?:loading/start|markAsRead)'),
  rule('api', ['GET'], '/v2/bot/richmenu/list'),
  rule('api', ['POST'], '/v2/bot/richmenu(?:/validate)?'),
  rule('api', ['POST'], '/v2/bot/richmenu/(?:batch|validate/batch)'),
  rule('api', ['GET'], '/v2/bot/richmenu/progress/batch'),
  rule('api', ['POST'], '/v2/bot/richmenu/bulk/(?:link|unlink)'),
  rule('api', ['GET'], '/v2/bot/richmenu/alias/list'),
  rule('api', ['POST'], '/v2/bot/richmenu/alias'),
  rule('api', ['GET', 'POST', 'DELETE'], `/v2/bot/richmenu/alias/${ID}`),
  rule('api', ['GET', 'DELETE'], `/v2/bot/richmenu/${ID}`),
  rule('api', ['GET', 'DELETE'], `/v2/bot/user/${ID}/richmenu`),
  rule('api', ['POST'], `/v2/bot/user/${ID}/richmenu/${ID}`),
  rule('api', ['GET'], '/v2/bot/channel/webhook/endpoint'),
  rule('api', ['PUT'], '/v2/bot/channel/webhook/endpoint', 'owner'),
  rule('api', ['POST'], '/v2/bot/channel/webhook/test', 'owner'),
  rule('data', ['GET'], `/v2/bot/message/${ID}/content(?:/preview|/transcoding)?`),
  rule('data', ['GET', 'POST'], `/v2/bot/richmenu/${ID}/content`),
];

/** 許可リストで当たる規則。HEAD は GET として見る。当たらなければ null */
export function findAllowRule(host: LineProxyHost, method: string, path: string): AllowRule | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return LINE_PROXY_ALLOWLIST.find((r) => r.host === host && r.methods.includes(m) && r.path.test(path)) ?? null;
}

// ─── 定数 ────────────────────────────────────────────────────────────────────

/** 送信の本文の上限（multicast の 500 人と 5 通で十分） */
const MAX_SEND_BODY = 1024 * 1024;
/** 送信以外（リッチメニュー画像など、バイナリ）の上限。LINE の画像の上限 1MB に余裕を持たせた */
const MAX_BINARY_BODY = 3 * 1024 * 1024;
/** 知らない宛先の友だちを作る数の上限。1 人ごとに getProfile と D1 の書き込みが要るので、サブリクエストを使い切らない */
const MAX_FRIEND_CREATIONS = 20;
/** messages_log は 12 列。D1 の 1 文 100 個の bind に収める */
const ROWS_PER_INSERT = 8;
const STATEMENTS_PER_BATCH = 50;
/** IN (...) の bind も 100 個まで */
const LOOKUP_CHUNK = 90;

const SEND_PATHS = new Set([
  '/v2/bot/message/push',
  '/v2/bot/message/multicast',
  '/v2/bot/message/broadcast',
  '/v2/bot/message/reply',
  '/v2/bot/message/narrowcast',
]);
const BULK_PATHS = new Set(['/v2/bot/message/broadcast', '/v2/bot/message/multicast', '/v2/bot/message/narrowcast']);

/** 送信を止めた 429 の出どころ。message は LINE と同じ文なので、source と reason で LINE 自身の 429 と見分ける */
const LIMIT_SOURCE = 'line-harness';

const AUTH_FAILED = {
  message: 'Authentication failed. Confirm that the access token in the authorization header is valid.',
};

/** push と multicast で友だちとして記録するのは実ユーザーだけ。グループ（C…）とルーム（R…）は記録しない */
const LINE_USER_ID_RE = /^U[0-9a-f]{32}$/;

const RESPONSE_HEADERS = ['content-type', 'x-line-request-id', 'x-line-accepted-request-id', 'retry-after'];

// ─── 呼び出し元の解決 ────────────────────────────────────────────────────────

interface ResolvedCaller {
  /** LINE に送るときのチャネルアクセストークン */
  upstreamToken: string;
  /** 登録済みのアカウントなら line_accounts.id。env の既定のトークンなら null */
  lineAccountId: string | null;
  accountName: string | null;
  /** 有効なアカウントの数 */
  accountCount: number;
  /** harness の API キーで来たときのスタッフ。チャネルアクセストークンなら null */
  staff: AuthenticatedStaff | null;
}

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

/**
 * トークンをチャネルに解決する。順は次のとおり:
 * 1. 有効なアカウントのチャネルアクセストークン → そのアカウント
 * 2. env LINE_CHANNEL_ACCESS_TOKEN → lineAccountId null
 * 3. harness の API キー → X-Line-Account-Id（id か channel_id）、無ければ有効なアカウントがちょうど 1 つならそれ、0 なら env のトークン
 */
async function resolveCaller(c: Context, token: string): Promise<ResolvedCaller | Response> {
  const active = await db.select().from(lineAccounts).where(eq(lineAccounts.isActive, 1));
  const accountCount = active.length;

  const byToken = active.find((a) => a.channelAccessToken === token);
  if (byToken) return { upstreamToken: token, lineAccountId: byToken.id, accountName: byToken.name, accountCount, staff: null };
  if (env.LINE_CHANNEL_ACCESS_TOKEN && token === env.LINE_CHANNEL_ACCESS_TOKEN) {
    return { upstreamToken: token, lineAccountId: null, accountName: null, accountCount, staff: null };
  }

  const staff = await authenticateApiToken(token);
  if (!staff) return json(AUTH_FAILED, 401);

  const requested = c.req.header('X-Line-Account-Id');
  let account: (typeof active)[number] | undefined;
  if (requested) {
    account = active.find((a) => a.id === requested || a.channelId === requested);
    if (!account) return json({ message: `Unknown X-Line-Account-Id: ${requested}` }, 400);
  } else if (accountCount === 1) {
    account = active[0];
  } else if (accountCount > 1) {
    return json({ message: 'Multiple LINE accounts registered — set the X-Line-Account-Id header' }, 400);
  }
  if (account) {
    return { upstreamToken: account.channelAccessToken, lineAccountId: account.id, accountName: account.name, accountCount, staff };
  }
  if (env.LINE_CHANNEL_ACCESS_TOKEN) {
    return { upstreamToken: env.LINE_CHANNEL_ACCESS_TOKEN, lineAccountId: null, accountName: null, accountCount, staff };
  }
  return json({ message: 'No LINE account configured' }, 400);
}

// ─── messages_log への記録 ──────────────────────────────────────────────────

type LogSource = 'external' | 'manual';

interface ParsedSend {
  to?: unknown;
  messages?: unknown;
}

interface LogRow {
  friendId: string;
  messageType: string;
  content: string;
  deliveryType: 'push' | null;
}

function asMessages(value: unknown): Message[] {
  if (!Array.isArray(value)) return [];
  return value.filter((m): m is Message => !!m && typeof m === 'object' && 'type' in m);
}

async function insertLogRows(rows: LogRow[], source: LogSource, lineAccountId: string | null): Promise<void> {
  if (rows.length === 0) return;
  const createdAt = jstNow();
  const values = rows.map((row) => ({
    id: crypto.randomUUID(),
    friendId: row.friendId,
    direction: 'outgoing' as const,
    messageType: row.messageType,
    content: row.content,
    broadcastId: null,
    scenarioStepId: null,
    deliveryType: row.deliveryType,
    source,
    lineAccountId,
    createdAt,
  }));
  const statements = [];
  for (let i = 0; i < values.length; i += ROWS_PER_INSERT) {
    statements.push(db.insert(messagesLog).values(values.slice(i, i + ROWS_PER_INSERT)));
  }
  for (let i = 0; i < statements.length; i += STATEMENTS_PER_BATCH) {
    const [first, ...rest] = statements.slice(i, i + STATEMENTS_PER_BATCH);
    await db.batch([first!, ...rest]);
  }
}

async function friendsByLineUserIds(userIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < userIds.length; i += LOOKUP_CHUNK) {
    const chunk = userIds.slice(i, i + LOOKUP_CHUNK);
    const rows = await db.select({ id: friends.id, lineUserId: friends.lineUserId }).from(friends).where(inArray(friends.lineUserId, chunk));
    for (const row of rows) found.set(row.lineUserId, row.id);
  }
  return found;
}

/**
 * 見たことの無い宛先の友だちを作る。line_account_id は新しく作った行にだけ入れる
 * （送信で既存の友だちのアカウントを付け替えない）。プロフィールが取れなくても行は作る。
 */
async function createFriendForRecipient(client: LineClient, userId: string, lineAccountId: string | null): Promise<string | null> {
  try {
    let profile: Awaited<ReturnType<LineClient['getProfile']>> | null = null;
    try {
      profile = await client.getProfile(userId);
    } catch (error) {
      console.error('[line-proxy] getProfile failed for', userId, error);
    }
    const now = jstNow();
    await db
      .insert(friends)
      .values({
        id: crypto.randomUUID(),
        lineUserId: userId,
        displayName: profile?.displayName ?? null,
        pictureUrl: profile?.pictureUrl ?? null,
        statusMessage: profile?.statusMessage ?? null,
        isFollowing: 1,
        firstFollowedAt: now,
        currentFollowStartedAt: now,
        lastFollowedAt: now,
        lineAccountId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: friends.lineUserId });
    const [row] = await db.select({ id: friends.id }).from(friends).where(eq(friends.lineUserId, userId)).limit(1);
    return row?.id ?? null;
  } catch (error) {
    console.error('[line-proxy] friend creation failed for', userId, error);
    return null;
  }
}

/** 1:1 の push は担当者の手動送信と同じく、チャットを in_progress にする */
async function touchChat(friendId: string): Promise<void> {
  const now = jstNow();
  await db.insert(chats).values({ id: crypto.randomUUID(), friendId, lastMessageAt: now, createdAt: now, updatedAt: now }).onConflictDoNothing();
  await db.update(chats).set({ status: 'in_progress', lastMessageAt: now, updatedAt: now }).where(eq(chats.friendId, friendId));
}

/**
 * 上流が 2xx を返した送信を記録する。投げない（送信は済んでいるので、記録の失敗で 200 を変えると再送＝二重送信になる）。
 * - push: 宛先の友だち（居なければ作る）に、メッセージ 1 通につき 1 行。delivery_type='push'。チャットを更新する
 * - multicast: 宛先ごと（重複を除く）に同じ。知らない宛先を作るのは 20 人まで
 * - broadcast: そのチャネルの追従者全員（followersForBroadcastLog）。delivery_type は NULL（月の送信数の数え方に合わせる）
 * - reply・narrowcast: 記録しない。reply の replyToken も narrowcast の対象も、Worker からは受け取った友だちを特定できず、
 *   行を作ると架空の送信になる（内部の reply は sendAndLog が残す）
 */
async function logProxySend(caller: ResolvedCaller, path: string, rawBody: string, source: LogSource): Promise<void> {
  try {
    const parsed = JSON.parse(rawBody) as ParsedSend;
    const messages = asMessages(parsed.messages);
    if (messages.length === 0) return;
    const payloads = messages.map(messageToLogPayload);
    const rowsFor = (friendId: string, deliveryType: 'push' | null): LogRow[] =>
      payloads.map((p) => ({ friendId, messageType: p.messageType, content: p.content, deliveryType }));
    const client = new LineClient(caller.upstreamToken);

    if (path === '/v2/bot/message/push' && typeof parsed.to === 'string') {
      if (!LINE_USER_ID_RE.test(parsed.to)) {
        console.warn(`[line-proxy] push to non-user target not logged: ${parsed.to.slice(0, 4)}…`);
        return;
      }
      const known = await friendsByLineUserIds([parsed.to]);
      const friendId = known.get(parsed.to) ?? (await createFriendForRecipient(client, parsed.to, caller.lineAccountId));
      if (!friendId) return;
      await insertLogRows(rowsFor(friendId, 'push'), source, caller.lineAccountId);
      await touchChat(friendId);
      return;
    }

    if (path === '/v2/bot/message/multicast' && Array.isArray(parsed.to)) {
      const userIds = [...new Set(parsed.to.filter((t): t is string => typeof t === 'string' && LINE_USER_ID_RE.test(t)))];
      const known = await friendsByLineUserIds(userIds);
      const rows: LogRow[] = [];
      let created = 0;
      let skipped = 0;
      for (const userId of userIds) {
        let friendId = known.get(userId) ?? null;
        if (!friendId) {
          if (created >= MAX_FRIEND_CREATIONS) {
            skipped++;
            continue;
          }
          created++;
          friendId = await createFriendForRecipient(client, userId, caller.lineAccountId);
        }
        if (friendId) rows.push(...rowsFor(friendId, 'push'));
      }
      if (skipped > 0) {
        console.warn(`[line-proxy] multicast: ${skipped} unknown recipients not logged (friend-creation cap ${MAX_FRIEND_CREATIONS})`);
      }
      await insertLogRows(rows, source, caller.lineAccountId);
      return;
    }

    if (path === '/v2/bot/message/broadcast') {
      const friendIds = await followersForBroadcastLog(caller.lineAccountId);
      if (!friendIds) return;
      await insertLogRows(
        friendIds.flatMap((id) => rowsFor(id, null)),
        source,
        caller.lineAccountId,
      );
      return;
    }

    if (path === '/v2/bot/message/reply' || path === '/v2/bot/message/narrowcast') {
      console.warn(`[line-proxy] ${path} forwarded but not logged (recipient cannot be resolved)`);
    }
  } catch (error) {
    console.error('[line-proxy] logProxySend failed:', error);
  }
}

// ─── 送信の門 ────────────────────────────────────────────────────────────────

/** waitUntil が使えないとき（実行コンテキストの外）は、その場で待つ */
async function runInBackground(c: Context, task: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    await task;
  }
}

/** multicast の宛先のうち、friends に無いものの数（重複を除く） */
async function countUnknownRecipients(userIds: string[]): Promise<number> {
  const unique = [...new Set(userIds.filter((u): u is string => typeof u === 'string'))];
  let known = 0;
  for (let i = 0; i < unique.length; i += LOOKUP_CHUNK) {
    const chunk = unique.slice(i, i + LOOKUP_CHUNK);
    const [row] = await db.select({ n: count() }).from(friends).where(inArray(friends.lineUserId, chunk));
    known += row?.n ?? 0;
  }
  return unique.length - known;
}

/** 自前の上限（quota.ts）。止めるなら 429 の応答を返す */
async function checkOwnLimits(caller: ResolvedCaller, path: string, parsed: ParsedSend): Promise<Response | null> {
  const usage = await getQuotaUsage();
  let estimate: number | null = null;
  if (usage.monthlyMessages.max > 0) {
    // 記録できない一斉送信は、月間の上限があるあいだは通さない（数えられない送信になる）
    if (path === '/v2/bot/message/narrowcast') {
      return json(
        {
          message: 'Sends without a determinable recipient list are not available while send limits are active.',
          source: LIMIT_SOURCE,
          reason: 'narrowcast-unrecordable',
        },
        429,
      );
    }
    if (path === '/v2/bot/message/broadcast' && caller.lineAccountId === null && caller.accountCount > 1) {
      return json(
        { message: 'Broadcast requires a registered channel account.', source: LIMIT_SOURCE, reason: 'broadcast-unregistered-channel' },
        429,
      );
    }
    const to = Array.isArray(parsed.to) ? parsed.to : null;
    const messageCount = Array.isArray(parsed.messages) && parsed.messages.length > 0 ? parsed.messages.length : 1;
    if (path === '/v2/bot/message/multicast') {
      estimate = to === null ? null : to.length * messageCount;
      if (to && to.length > MAX_FRIEND_CREATIONS && (await countUnknownRecipients(to as string[])) > MAX_FRIEND_CREATIONS) {
        return json({ message: 'Too many unregistered recipients.', source: LIMIT_SOURCE, reason: 'too-many-unregistered-recipients' }, 429);
      }
    } else {
      estimate = (await countFollowersForAllTarget(caller.lineAccountId)) * messageCount;
    }
  }
  if (usage.exceeded || wouldExceedMonthlyQuota(usage, estimate)) {
    // usage.exceeded は友だち数の上限でも立つ。理由まで monthly と言うと「追加メッセージを買う」誤った対処に誘う
    const monthlyOver = usage.monthlyMessages.max > 0 && usage.monthlyMessages.used >= usage.monthlyMessages.max;
    const friendsOver = usage.friends.max > 0 && usage.friends.used > usage.friends.max;
    return json(
      {
        message: LINE_MONTHLY_LIMIT_MESSAGE,
        source: LIMIT_SOURCE,
        reason: friendsOver && !monthlyOver ? 'friends-exceeded' : 'monthly-messages-exceeded',
      },
      429,
    );
  }
  return null;
}

/** 一斉送信の人数（LINE プランの残量と比べる）。multicast は重複を除いた宛先数、broadcast は配信できる友だち数、narrowcast は 0 */
function bulkAudience(caller: ResolvedCaller, path: string, parsed: ParsedSend): number | (() => Promise<number>) {
  if (path === '/v2/bot/message/multicast') {
    return Array.isArray(parsed.to) ? new Set(parsed.to.filter((t): t is string => typeof t === 'string')).size : 0;
  }
  if (path === '/v2/bot/message/broadcast' && (caller.lineAccountId || caller.accountCount <= 1)) {
    return allTargetGuardAudience(caller.lineAccountId, caller.accountCount <= 1);
  }
  // narrowcast と、複数アカウントで未登録の env トークンの broadcast は人数が決まらない。残量 0 のときだけ止める
  return 0;
}

/** LINE プランの残量の送信前の検査。足りなければ通知を裏で走らせて 429 を返す */
async function guardLinePlanQuota(c: Context, caller: ResolvedCaller, audience: number | (() => Promise<number>)): Promise<Response | null> {
  const shortfall = await getLinePlanQuotaShortfall(new LineClient(caller.upstreamToken), audience, caller.upstreamToken);
  if (!shortfall) return null;
  await runInBackground(
    c,
    notifyQuotaAlert({ lineAccountId: caller.lineAccountId ?? 'default', accountName: caller.accountName, shortfall, source: 'proxy-pre-send' }),
  );
  return json(
    { message: LINE_MONTHLY_LIMIT_MESSAGE, source: LIMIT_SOURCE, reason: 'line-plan-quota-insufficient', quota: shortfall },
    429,
  );
}

/**
 * LINE が月間上限の 429 で拒んだ一斉送信を知らせる（送信前の検査が fail-open で通したときの最後の網）。
 * 残量は読み直して添える。読めなければ limit 0 の形で「超過した事実」だけを知らせる。投げない。
 */
async function notifyUpstreamPlanQuota429(caller: ResolvedCaller, audience: number | (() => Promise<number>)): Promise<void> {
  try {
    let audienceCount = 0;
    try {
      audienceCount = typeof audience === 'function' ? await audience() : audience;
    } catch (error) {
      console.error('[line-proxy] audience count for quota alert failed (using 0):', error);
    }
    let shortfall: PlanQuotaShortfall = { limit: 0, consumption: 0, remaining: 0, audience: audienceCount };
    try {
      // 429 の直後なので、送信前のキャッシュ（超過前の残量）を使わない
      const snapshot = await readPlanQuotaSnapshot(new LineClient(caller.upstreamToken));
      if (snapshot) shortfall = { ...snapshot, audience: audienceCount };
    } catch (error) {
      console.error('[line-proxy] quota re-read after upstream 429 failed:', error);
    }
    await notifyQuotaAlert({ lineAccountId: caller.lineAccountId ?? 'default', accountName: caller.accountName, shortfall, source: 'proxy-upstream-429' });
  } catch (error) {
    console.error('[line-proxy] upstream 429 quota alert failed:', error);
  }
}

function isMonthlyLimitBody(text: string): boolean {
  try {
    return (JSON.parse(text) as { message?: unknown }).message === LINE_MONTHLY_LIMIT_MESSAGE;
  } catch {
    return false;
  }
}

/** 受け取ったパスを %デコードする。ID に使えない文字（`/` `.` `%` など）はデコード後の許可リストの照合で落ちる */
function decodePath(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

// ─── 入口 ────────────────────────────────────────────────────────────────────

/**
 * `/line-api/*`（host 'api'）と `/line-api-data/*`（host 'data'）の処理。
 * 応答は LINE のものをそのまま返す（返すヘッダは content-type・x-line-request-id・x-line-accepted-request-id・retry-after）。
 * 独自の失敗はどれも `{message}` の形（401 認証、400 アカウント指定と Source ヘッダ、403 役割、404 許可リスト外、413、429 送信の門、502 上流）。
 */
export async function handleLineProxy(c: Context, host: LineProxyHost): Promise<Response> {
  const prefix = host === 'api' ? '/line-api' : '/line-api-data';
  const url = new URL(c.req.url);
  const path = decodePath(url.pathname.slice(prefix.length));
  const method = c.req.method.toUpperCase();
  const allow = path === null ? null : findAllowRule(host, method, path);
  if (path === null || !allow) return json({ message: 'Not found' }, 404);

  const token = readBearerToken(c);
  if (!token) return json(AUTH_FAILED, 401);
  const caller = await resolveCaller(c, token);
  if (caller instanceof Response) return caller;
  if (allow.role === 'owner' && caller.staff && caller.staff.role !== 'owner') {
    return json({ message: 'この操作にはowner権限が必要です' }, 403);
  }

  const isSend = host === 'api' && method === 'POST' && SEND_PATHS.has(path);

  // 自動の送信と、人が行う個別の返信を分ける。manual は 1:1 の push だけ。上流へは渡さない
  const requestedSource = c.req.header('X-Line-Harness-Source');
  let logSource: LogSource = 'external';
  if (isSend && requestedSource) {
    if (requestedSource !== 'manual') return json({ message: 'X-Line-Harness-Source must be manual' }, 400);
    if (path !== '/v2/bot/message/push') {
      return json({ message: 'X-Line-Harness-Source: manual is only supported for push messages' }, 400);
    }
    logSource = 'manual';
  }

  // 送信は記録のためにテキストで、それ以外（画像のアップロードなど）はバイトのまま読む
  let rawBody: string | undefined;
  let binaryBody: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const cap = isSend ? MAX_SEND_BODY : MAX_BINARY_BODY;
    const declared = Number.parseInt(c.req.header('Content-Length') ?? '', 10);
    if (Number.isFinite(declared) && declared > cap) return json({ message: 'Payload too large' }, 413);
    if (isSend) {
      rawBody = await c.req.text();
      if (new TextEncoder().encode(rawBody).byteLength > cap) return json({ message: 'Payload too large' }, 413);
    } else {
      binaryBody = await c.req.arrayBuffer();
      if (binaryBody.byteLength > cap) return json({ message: 'Payload too large' }, 413);
    }
  }

  const isBulk = isSend && BULK_PATHS.has(path);
  let parsed: ParsedSend = {};
  if (isBulk && rawBody) {
    try {
      parsed = JSON.parse(rawBody) as ParsedSend;
    } catch {
      // 壊れた本文は LINE に断らせる
    }
  }
  let audience: number | (() => Promise<number>) = 0;
  if (isBulk) {
    if (quotaEnabled()) {
      const blocked = await checkOwnLimits(caller, path, parsed);
      if (blocked) return blocked;
    }
    audience = bulkAudience(caller, path, parsed);
    const blocked = await guardLinePlanQuota(c, caller, audience);
    if (blocked) return blocked;
  }

  const headers: Record<string, string> = {};
  const contentType = c.req.header('Content-Type');
  if (contentType) headers['Content-Type'] = contentType;
  const retryKey = c.req.header('X-Line-Retry-Key');
  if (retryKey) headers['X-Line-Retry-Key'] = retryKey;

  let upstream: Response;
  try {
    upstream = await forwardToLine({
      host,
      method,
      path,
      search: url.search,
      channelAccessToken: caller.upstreamToken,
      headers,
      body: rawBody ?? binaryBody,
    });
  } catch (error) {
    console.error('[line-proxy] upstream fetch failed:', error);
    return json({ message: 'Upstream request failed' }, 502);
  }

  if (isSend && upstream.ok && rawBody) {
    // 記録は応答を遅らせない（遅れるとクライアントが再送して二重送信になる）。
    // ただし月間の上限があるときの broadcast と multicast は、記録してから返す（次の要求の門で数えるため）
    const logging = logProxySend(caller, path, rawBody, logSource);
    const awaitFirst =
      (path === '/v2/bot/message/broadcast' || path === '/v2/bot/message/multicast') && quotaConfig().monthlyMessagesMax > 0;
    if (awaitFirst) await logging;
    else await runInBackground(c, logging);
  }

  const responseHeaders = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }

  if (isBulk && upstream.status === 429) {
    const text = await upstream.text();
    if (isMonthlyLimitBody(text)) {
      await runInBackground(c, notifyUpstreamPlanQuota429(caller, audience));
    } else {
      // 文言が合わない 429 は網の外に落ちる。LINE が文言を変えたときに気づけるよう必ず残す
      console.warn(`[line-proxy] bulk send got a non-quota-matched 429 from LINE: ${text.slice(0, 200)}`);
    }
    return new Response(text, { status: upstream.status, headers: responseHeaders });
  }

  // 本文は流したまま返す（api-data の画像や動画を文字列にしない）
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
