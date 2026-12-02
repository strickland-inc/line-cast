import { db } from 'void/db';
import { listShellAccounts } from '../admin-shell';
import { getChatByFriendId } from '../chats/state';
import { getFriendById } from '../friends/friends';
import { rawSql } from '../mileage/raw';
import { getFriendRichMenu } from '../richmenus/raw';
import { getFriendDetail, getFriendMileage } from './friends-detail';

export async function friendInAccount(friendId: string, accountId: string | null) {
  const friend = await getFriendById(friendId);
  if (!friend) return null;
  if (friend.lineAccountId && accountId && friend.lineAccountId !== accountId) return null;
  return friend;
}

export async function friendOtherAccount(friendId: string, accountId: string): Promise<{ id: string; name: string } | null> {
  const friend = await getFriendById(friendId);
  if (!friend?.lineAccountId || friend.lineAccountId === accountId) return null;
  const accounts = await listShellAccounts();
  const other = accounts.find((a) => a.id === friend.lineAccountId);
  return other ? { id: other.id, name: other.name } : null;
}

export interface ChatVersions {
  list: string;
  thread: string | null;
}

export async function chatVersions(accountId: string, friendId: string | null): Promise<ChatVersions> {
  const [lastMessage] = await db.all<{ created_at: string | null }>(
    rawSql(
      `SELECT m.created_at FROM messages_log m INNER JOIN friends f ON f.id = m.friend_id
        WHERE f.line_account_id = ? AND (m.delivery_type IS NULL OR m.delivery_type != 'test')
        ORDER BY m.created_at DESC LIMIT 1`,
      [accountId],
    ),
  );
  const [chatRow] = await db.all<{ updated: string | null; n: number }>(
    rawSql(
      `SELECT MAX(c.updated_at) AS updated, COUNT(*) AS n FROM chats c INNER JOIN friends f ON f.id = c.friend_id
        WHERE f.line_account_id = ?`,
      [accountId],
    ),
  );
  const list = `${lastMessage?.created_at ?? '-'}|${chatRow?.updated ?? '-'}|${chatRow?.n ?? 0}`;
  if (!friendId) return { list, thread: null };
  const [thread] = await db.all<{ last: string | null; n: number; updated: string | null }>(
    rawSql(
      `SELECT (SELECT MAX(created_at) FROM messages_log WHERE friend_id = ? AND (delivery_type IS NULL OR delivery_type != 'test')) AS last,
              (SELECT COUNT(*) FROM messages_log WHERE friend_id = ?) AS n,
              (SELECT updated_at FROM chats WHERE friend_id = ?) AS updated`,
      [friendId, friendId, friendId],
    ),
  );
  return { list, thread: `${thread?.last ?? '-'}|${thread?.n ?? 0}|${thread?.updated ?? '-'}` };
}

export interface FriendPanelMileage {
  programName: string;
  available: number;
  pending: number;
  history: Array<{ id: string; amount: number; reason: string; status: string; occurredAt: string }>;
}

export async function loadFriendPanel(friendId: string) {
  const [detail, mileage, chat] = await Promise.all([
    getFriendDetail(friendId),
    getFriendMileage(friendId, 3).catch((error: unknown) => {
      console.error('[admin-friend] mileage failed', error);
      return null;
    }),
    getChatByFriendId(friendId),
  ]);
  const panelMileage: FriendPanelMileage | null = mileage
    ? {
        programName: mileage.summary.programName,
        available: mileage.summary.available,
        pending: mileage.summary.pending,
        history: mileage.history.map((h) => ({ id: h.id, amount: h.amount, reason: h.reason, status: h.status, occurredAt: h.occurredAt })),
      }
    : null;
  return {
    friend: detail,
    mileage: panelMileage,
    chat: { status: chat?.status ?? 'resolved', notes: chat?.notes ?? null },
  };
}

export type FriendPanel = Awaited<ReturnType<typeof loadFriendPanel>>;

export async function loadFriendRichMenu(friendId: string): Promise<{ ok: true; id: string | null; name: string | null; isDefault: boolean } | { ok: false }> {
  try {
    return { ok: true, ...(await getFriendRichMenu(friendId)) };
  } catch (error) {
    console.error('[admin-friend] rich menu failed', error);
    return { ok: false };
  }
}
