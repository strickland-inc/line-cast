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

export function findAllowRule(host: LineProxyHost, method: string, path: string): AllowRule | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return LINE_PROXY_ALLOWLIST.find((r) => r.host === host && r.methods.includes(m) && r.path.test(path)) ?? null;
}

const MAX_SEND_BODY = 1024 * 1024;
const MAX_BINARY_BODY = 3 * 1024 * 1024;
const MAX_FRIEND_CREATIONS = 20;
const ROWS_PER_INSERT = 8;
const STATEMENTS_PER_BATCH = 50;
const LOOKUP_CHUNK = 90;

const SEND_PATHS = new Set([
  '/v2/bot/message/push',
  '/v2/bot/message/multicast',
  '/v2/bot/message/broadcast',
  '/v2/bot/message/reply',
  '/v2/bot/message/narrowcast',
]);
const BULK_PATHS = new Set(['/v2/bot/message/broadcast', '/v2/bot/message/multicast', '/v2/bot/message/narrowcast']);

const LIMIT_SOURCE = 'line-harness';

const AUTH_FAILED = {
  message: 'Authentication failed. Confirm that the access token in the authorization header is valid.',
};

const LINE_USER_ID_RE = /^U[0-9a-f]{32}$/;

const RESPONSE_HEADERS = ['content-type', 'x-line-request-id', 'x-line-accepted-request-id', 'retry-after'];

interface ResolvedCaller {
  upstreamToken: string;
  lineAccountId: string | null;
  accountName: string | null;
  accountCount: number;
  staff: AuthenticatedStaff | null;
}

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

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

async function touchChat(friendId: string): Promise<void> {
  const now = jstNow();
  await db.insert(chats).values({ id: crypto.randomUUID(), friendId, lastMessageAt: now, createdAt: now, updatedAt: now }).onConflictDoNothing();
  await db.update(chats).set({ status: 'in_progress', lastMessageAt: now, updatedAt: now }).where(eq(chats.friendId, friendId));
}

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

async function runInBackground(c: Context, task: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    await task;
  }
}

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

async function checkOwnLimits(caller: ResolvedCaller, path: string, parsed: ParsedSend): Promise<Response | null> {
  const usage = await getQuotaUsage();
  let estimate: number | null = null;
  if (usage.monthlyMessages.max > 0) {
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

function bulkAudience(caller: ResolvedCaller, path: string, parsed: ParsedSend): number | (() => Promise<number>) {
  if (path === '/v2/bot/message/multicast') {
    return Array.isArray(parsed.to) ? new Set(parsed.to.filter((t): t is string => typeof t === 'string')).size : 0;
  }
  if (path === '/v2/bot/message/broadcast' && (caller.lineAccountId || caller.accountCount <= 1)) {
    return allTargetGuardAudience(caller.lineAccountId, caller.accountCount <= 1);
  }
  return 0;
}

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

function decodePath(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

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

  const requestedSource = c.req.header('X-Line-Harness-Source');
  let logSource: LogSource = 'external';
  if (isSend && requestedSource) {
    if (requestedSource !== 'manual') return json({ message: 'X-Line-Harness-Source must be manual' }, 400);
    if (path !== '/v2/bot/message/push') {
      return json({ message: 'X-Line-Harness-Source: manual is only supported for push messages' }, 400);
    }
    logSource = 'manual';
  }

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
      console.warn(`[line-proxy] bulk send got a non-quota-matched 429 from LINE: ${text.slice(0, 200)}`);
    }
    return new Response(text, { status: upstream.status, headers: responseHeaders });
  }

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
