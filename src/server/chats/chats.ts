// 個別チャット（/api/chats）。
// 一覧と詳細の `id` は friend_id（`POST /api/chats` だけは chats.id を返す）。
import { friends, messagesLog } from '@schema';
import { and, db, desc, eq, isNull, ne, or, sql } from 'void/db';
import { z } from 'zod';
import { env } from 'void/env';
import { getFriendById } from '../friends/friends';
import { ApiError } from '../http';
import { resolveSenderForFriend } from '../line/accounts';
import { sendAndLog } from '../line/send';
import type { Message } from '../line/types';
import { extractFlexAltText } from '../messages/build';
import { appendFriendToTrackedLinks, autoTrackContent } from '../messages/tracking';
import { rawSql } from '../mileage/raw';
import { jstNow } from '../time';
import { createChat, getChatByFriendId, getChatById, updateChat, type ChatRow } from './state';
import { listAllUnansweredRows } from './unanswered';

const notTest = or(isNull(messagesLog.deliveryType), ne(messagesLog.deliveryType, 'test'));

// ─── 一覧 ─────────────────────────────────────────────────────────────────

export interface ListChatsOptions {
  status?: string;
  operatorId?: string;
  lineAccountId?: string;
  unansweredOnly?: boolean;
  /** 1〜1000。既定 300 */
  limit?: number;
  beforeAt?: string;
  beforeId?: string;
}

interface ChatListRow {
  id: string;
  friend_id: string;
  display_name: string | null;
  picture_url: string | null;
  operator_id: string | null;
  status: string;
  notes: string | null;
  last_message_at: string | null;
  last_message_content: string | null;
  last_message_direction: string | null;
  last_message_type: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export function readChatListLimit(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? Math.min(1000, Math.max(1, n)) : 300;
}

/**
 * メッセージの履歴（test 配信を除く）か chats の行がある友だち。最後のメッセージが新しい順。
 * `unansweredOnly` のときは全件を取り、未返信の判定で絞って、未返信の受信で上書きして並べ直す（カーソルは見ない）。
 */
export async function listChats(opts: ListChatsOptions) {
  let unanswered: Map<string, Awaited<ReturnType<typeof listAllUnansweredRows>>[number]> | null = null;
  if (opts.unansweredOnly) {
    unanswered = new Map((await listAllUnansweredRows()).map((r) => [r.friendId, r]));
    if (unanswered.size === 0) return [];
  }

  const accountFilter = opts.lineAccountId ? `friend_id IN (SELECT id FROM friends WHERE line_account_id = ?)` : `1=1`;
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (opts.lineAccountId) values.push(opts.lineAccountId, opts.lineAccountId);
  if (opts.status) {
    conditions.push(`COALESCE(c.status, 'resolved') = ?`);
    values.push(opts.status);
  }
  if (opts.operatorId) {
    conditions.push('c.operator_id = ?');
    values.push(opts.operatorId);
  }
  if (opts.lineAccountId) {
    conditions.push('f.line_account_id = ?');
    values.push(opts.lineAccountId);
  }
  const useCursor = !opts.unansweredOnly && Boolean(opts.beforeAt && opts.beforeId);
  if (useCursor) {
    conditions.push('(d.last_message_at < ? OR (d.last_message_at = ? AND d.friend_id < ?))');
    values.push(opts.beforeAt, opts.beforeAt, opts.beforeId);
  }
  // 未返信だけのときは全件（SQLite の LIMIT -1 は上限なし）
  values.push(opts.unansweredOnly ? -1 : (opts.limit ?? 300));
  const pageNeedsChats = Boolean(opts.status || opts.operatorId);
  const latestChatJoin = `LEFT JOIN chats c ON c.id = (SELECT id FROM chats WHERE friend_id = f.id ORDER BY created_at DESC LIMIT 1)`;

  const rows = await db.all<ChatListRow>(
    rawSql(
      `WITH last_any AS MATERIALIZED (
         SELECT friend_id, MAX(created_at) AS last_message_at FROM messages_log
          WHERE (delivery_type IS NULL OR delivery_type != 'test') AND ${accountFilter}
          GROUP BY friend_id
       ),
       deduped AS MATERIALIZED (
         SELECT friend_id, MAX(last_message_at) AS last_message_at FROM (
           SELECT friend_id, last_message_at FROM last_any
           UNION ALL
           SELECT friend_id, last_message_at FROM chats WHERE ${accountFilter}
         ) GROUP BY friend_id
       ),
       page AS MATERIALIZED (
         SELECT d.friend_id, d.last_message_at FROM deduped d
          INNER JOIN friends f ON f.id = d.friend_id
          ${pageNeedsChats ? latestChatJoin : ''}
          WHERE 1=1 ${conditions.map((c) => `AND ${c}`).join(' ')}
          ORDER BY d.last_message_at DESC, d.friend_id DESC
          LIMIT ?
       ),
       recent_msg AS (
         SELECT friend_id,
                CASE WHEN message_type = 'text' THEN SUBSTR(content, 1, 200) ELSE NULL END AS content,
                direction, message_type, MAX(created_at) AS preview_at
           FROM messages_log
          WHERE (delivery_type IS NULL OR delivery_type != 'test') AND friend_id IN (SELECT friend_id FROM page)
          GROUP BY friend_id
       )
       SELECT f.id AS id, f.id AS friend_id, f.display_name, f.picture_url,
              c.operator_id, COALESCE(c.status, 'resolved') AS status, c.notes,
              COALESCE(rm.preview_at, d.last_message_at) AS last_message_at,
              rm.content AS last_message_content, rm.direction AS last_message_direction, rm.message_type AS last_message_type,
              COALESCE(c.created_at, d.last_message_at) AS created_at,
              COALESCE(c.updated_at, d.last_message_at) AS updated_at
         FROM page d
         INNER JOIN friends f ON f.id = d.friend_id
         ${latestChatJoin}
         LEFT JOIN recent_msg rm ON rm.friend_id = f.id
        ORDER BY d.last_message_at DESC, d.friend_id DESC`,
      values,
    ),
  );

  let data = rows.map((r) => ({
    id: r.id,
    friendId: r.friend_id,
    friendName: r.display_name || '名前なし',
    friendPictureUrl: r.picture_url || null,
    operatorId: r.operator_id,
    status: r.status,
    notes: r.notes,
    lastMessageAt: r.last_message_at,
    lastMessageContent: r.last_message_content || null,
    lastMessageDirection: r.last_message_direction || null,
    lastMessageType: r.last_message_type || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  if (unanswered) {
    const map = unanswered;
    data = data
      .filter((row) => map.has(row.id))
      .map((row) => {
        const u = map.get(row.id)!;
        return {
          ...row,
          lastMessageAt: u.lastIncomingAt,
          lastMessageContent: u.lastIncomingType === 'text' ? u.lastIncomingContent : null,
          lastMessageDirection: 'incoming',
          lastMessageType: u.lastIncomingType,
        };
      })
      .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
  }
  return data;
}

// ─── 詳細 ─────────────────────────────────────────────────────────────────

/** `:id` は chats.id か friend.id。chats の行は作らない。無ければ 404 `Chat not found` */
export async function getChatDetail(rawId: string) {
  let chat = await getChatById(rawId);
  let friendId: string;
  if (chat) {
    friendId = chat.friendId;
  } else {
    const friend = await getFriendById(rawId);
    if (!friend) throw new ApiError(404, 'Chat not found');
    friendId = friend.id;
    chat = await getChatByFriendId(friend.id);
  }
  const [friend] = await db
    .select({ displayName: friends.displayName, pictureUrl: friends.pictureUrl })
    .from(friends)
    .where(eq(friends.id, friendId))
    .limit(1);
  // 新しい 1000 件を古い順に
  const messages = (
    await db
      .select({
        id: messagesLog.id,
        direction: messagesLog.direction,
        messageType: messagesLog.messageType,
        content: messagesLog.content,
        createdAt: messagesLog.createdAt,
      })
      .from(messagesLog)
      .where(and(eq(messagesLog.friendId, friendId), notTest))
      .orderBy(desc(messagesLog.createdAt))
      .limit(1000)
  ).reverse();
  return {
    id: friendId,
    friendId,
    friendName: friend?.displayName || '名前なし',
    friendPictureUrl: friend?.pictureUrl || null,
    operatorId: chat?.operatorId ?? null,
    status: chat?.status ?? 'resolved',
    notes: chat?.notes ?? null,
    lastMessageAt: chat?.lastMessageAt ?? null,
    createdAt: chat?.createdAt ?? null,
    messages,
  };
}

// ─── 作成・更新 ───────────────────────────────────────────────────────────

export const createChatBody = z.object(
  {
    friendId: z.string({ error: 'friendId is required' }).min(1, { error: 'friendId is required' }),
    operatorId: z.string().nullish(),
    lineAccountId: z.string().nullish(),
  },
  { error: 'friendId is required' },
);

/** 1 友だち 1 行。既にあればそれを返す。`lineAccountId` があれば既存の行でも上書きする */
export async function createChatForFriend(input: z.infer<typeof createChatBody>): Promise<ChatRow> {
  const chat = await createChat({ friendId: input.friendId, operatorId: input.operatorId ?? null });
  if (input.lineAccountId) {
    await updateChat(chat.id, { lineAccountId: input.lineAccountId });
    return { ...chat, lineAccountId: input.lineAccountId };
  }
  return chat;
}

export const updateChatBody = z.object(
  {
    operatorId: z.string({ error: 'operatorId must be a string or null' }).nullable().optional(),
    status: z.enum(['unread', 'in_progress', 'resolved'], { error: "status must be 'unread', 'in_progress' or 'resolved'" }).optional(),
    notes: z.string({ error: 'notes must be a string' }).nullable().optional(),
  },
  { error: 'Invalid body' },
);

/**
 * `:id`（chats.id か friend.id）の行を引く。friend.id で行が無ければ、最後のメッセージの時刻で
 * `resolved` の行を作る（push だけを受けた友だちもチャットの画面に出すため）。友だちも居なければ null。
 */
export async function resolveOrCreateChat(id: string): Promise<ChatRow | null> {
  const existing = await getChatById(id);
  if (existing) return existing;
  const friend = await getFriendById(id);
  if (!friend) return null;
  const byFriend = await getChatByFriendId(friend.id);
  if (byFriend) return byFriend;
  const [last] = await db
    .select({ last: sql<string | null>`MAX(${messagesLog.createdAt})` })
    .from(messagesLog)
    .where(and(eq(messagesLog.friendId, friend.id), notTest));
  return createChat({ friendId: friend.id, status: 'resolved', lastMessageAt: last?.last ?? null });
}

export async function updateChatState(id: string, input: z.infer<typeof updateChatBody>) {
  const chat = await resolveOrCreateChat(id);
  if (!chat) throw new ApiError(404, 'Not found');
  await updateChat(chat.id, input);
  const updated = await getChatById(chat.id);
  if (!updated) throw new ApiError(404, 'Not found');
  return { id: updated.friendId, friendId: updated.friendId, operatorId: updated.operatorId, status: updated.status, notes: updated.notes };
}

// ─── 入力中の表示と送信 ───────────────────────────────────────────────────

export function clampLoadingSeconds(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 5;
  return Math.min(60, Math.max(5, n));
}

/** LINE に「入力中」を出す。送信元は友だちのアカウント（割り当て済みのアカウントが使えなければ止める） */
export async function startChatLoading(id: string, loadingSeconds: number) {
  const chat = await resolveOrCreateChat(id);
  if (!chat) throw new ApiError(404, 'Chat not found');
  const friend = await getFriendById(chat.friendId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const sender = await resolveSenderForFriend(friend);
  await sender.client.showLoadingAnimation(friend.lineUserId, loadingSeconds);
  return { started: true as const, loadingSeconds };
}

export const sendChatBody = z.object(
  {
    content: z.string({ error: 'content is required' }).min(1, { error: 'content is required' }),
    messageType: z.string({ error: 'Unsupported message type' }).optional(),
    trackLinks: z.boolean().optional(),
  },
  { error: 'content is required' },
);

/** 管理画面の個別送信。送った本文（計測リンクに変えた後）を messages_log に `manual` で残し、チャットを `in_progress` にする */
export async function sendChatMessage(id: string, body: z.infer<typeof sendChatBody>, requestOrigin: string) {
  const chat = await resolveOrCreateChat(id);
  if (!chat) throw new ApiError(404, 'Chat not found');
  const messageType = body.messageType ?? 'text';
  if (!['text', 'flex', 'image'].includes(messageType)) throw new ApiError(400, 'Unsupported message type');
  const friend = await getFriendById(chat.friendId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const sender = await resolveSenderForFriend(friend);

  const workerUrl = env.WORKER_URL?.trim() || requestOrigin;
  let tracked = { messageType, content: body.content };
  if (body.trackLinks !== false) {
    tracked = await autoTrackContent(messageType, body.content, workerUrl, { lineAccountId: sender.lineAccountId });
  }
  // 計測を止めても、既にある /t リンクにはこの1人の印を付ける。画像の URL は触らない
  if (tracked.messageType !== 'image') {
    tracked = { ...tracked, content: await appendFriendToTrackedLinks(tracked.content, workerUrl, friend.id) };
  }

  let message: Message;
  try {
    if (tracked.messageType === 'flex') {
      const contents = JSON.parse(tracked.content);
      message = { type: 'flex', altText: extractFlexAltText(contents), contents };
    } else if (tracked.messageType === 'image') {
      const parsed = JSON.parse(tracked.content) as { originalContentUrl: string; previewImageUrl: string };
      message = { type: 'image', originalContentUrl: parsed.originalContentUrl, previewImageUrl: parsed.previewImageUrl };
    } else {
      message = { type: 'text', text: tracked.content };
    }
  } catch {
    throw new ApiError(400, 'content must be valid JSON');
  }

  const result = await sendAndLog(
    sender.client,
    { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [message] },
    { source: 'manual', lineAccountId: sender.lineAccountId },
  );
  await updateChat(chat.id, { status: 'in_progress', lastMessageAt: jstNow() });
  return { sent: true as const, messageId: result.logIds[0] ?? null };
}
