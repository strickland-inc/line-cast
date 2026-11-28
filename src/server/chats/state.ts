// chats の行（1 友だち 1 行、UNIQUE(friend_id)）の読み書き。
import { chats } from '@schema';
import { db, desc, eq, sql } from 'void/db';
import { jstNow } from '../time';

export type ChatRow = typeof chats.$inferSelect;
export type ChatStatus = ChatRow['status'];

export async function getChatById(id: string): Promise<ChatRow | null> {
  const [row] = await db.select().from(chats).where(eq(chats.id, id)).limit(1);
  return row ?? null;
}

export async function getChatByFriendId(friendId: string): Promise<ChatRow | null> {
  const [row] = await db.select().from(chats).where(eq(chats.friendId, friendId)).orderBy(desc(chats.createdAt)).limit(1);
  return row ?? null;
}

/**
 * 友だちの chats の行を作る。既にあれば作らずにその行を返す（同時に作っても1行に収まる）。
 * status は省略すると DB の既定の `unread`（`POST /api/chats` と受信のとき）。
 * 管理画面の遅延作成は `resolved` を渡す。
 */
export async function createChat(input: {
  friendId: string;
  operatorId?: string | null;
  status?: ChatStatus;
  /** 省略すると今の時刻。管理画面の遅延作成は、実際の最後のメッセージの時刻（無ければ null）を渡す */
  lastMessageAt?: string | null;
}): Promise<ChatRow> {
  const now = jstNow();
  const lastMessageAt = input.lastMessageAt === undefined ? now : input.lastMessageAt;
  await db.run(sql`
    INSERT OR IGNORE INTO chats (id, friend_id, operator_id, status, last_message_at, created_at, updated_at)
    SELECT ${crypto.randomUUID()}, ${input.friendId}, ${input.operatorId ?? null}, ${input.status ?? 'unread'}, ${lastMessageAt}, ${now}, ${now}
     WHERE NOT EXISTS (SELECT 1 FROM chats WHERE friend_id = ${input.friendId})`);
  const row = await getChatByFriendId(input.friendId);
  if (!row) throw new Error('chat row disappeared after insert');
  return row;
}

export interface ChatUpdate {
  operatorId?: string | null;
  status?: ChatStatus;
  notes?: string | null;
  lastMessageAt?: string;
  lineAccountId?: string | null;
}

/** 渡した項目だけを書く。何も無ければ書かない */
export async function updateChat(id: string, updates: ChatUpdate): Promise<void> {
  const set: Partial<typeof chats.$inferInsert> = {};
  if (updates.operatorId !== undefined) set.operatorId = updates.operatorId;
  if (updates.status !== undefined) set.status = updates.status;
  if (updates.notes !== undefined) set.notes = updates.notes;
  if (updates.lastMessageAt !== undefined) set.lastMessageAt = updates.lastMessageAt;
  if (updates.lineAccountId !== undefined) set.lineAccountId = updates.lineAccountId;
  if (Object.keys(set).length === 0) return;
  await db.update(chats).set({ ...set, updatedAt: jstNow() }).where(eq(chats.id, id));
}

/**
 * 友だちからの受信（auto reply に一致しなかったテキストと、テキスト以外）で呼ぶ。
 * 行が無ければ作り、`resolved` なら `unread` に戻し、`last_message_at` を今にする。
 */
export async function upsertChatOnMessage(friendId: string): Promise<ChatRow> {
  const chat = (await getChatByFriendId(friendId)) ?? (await createChat({ friendId }));
  const status: ChatStatus = chat.status === 'resolved' ? 'unread' : chat.status;
  await updateChat(chat.id, { status, lastMessageAt: jstNow() });
  return (await getChatById(chat.id)) ?? chat;
}
