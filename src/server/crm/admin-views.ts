// 管理画面のメインの画面（/admin、/admin/friends、/admin/tags、/admin/chats）の loader と action だけが使う読み取り。
// API の処理（friends-list.ts、chats/ など）は直さず、画面に要る形だけここで足す。
import { db, sql } from 'void/db';
import { listShellAccounts } from '../admin-shell';
import { getDeliveryHealth, type DeliveryHealthAccount } from '../accounts/stats';
import { listBroadcasts, serializeBroadcast } from '../broadcasts/repo';
import { getChatByFriendId } from '../chats/state';
import { computeUnansweredInbox } from '../chats/unanswered';
import { getFriendById } from '../friends/friends';
import { rawSql } from '../mileage/raw';
import { getFriendRichMenu } from '../richmenus/raw';
import { getFriendDetail, getFriendMileage } from './friends-detail';
import { countFriends } from './friends-list';

const JST_OFFSET_MS = 9 * 3600_000;

/** friends.created_at と同じ形（JST、末尾なし）の時刻 */
function naiveJst(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 23);
}

/** 今日の 0:00（JST）と、直近7日の起点 */
export function friendAddWindows(now: Date = new Date()): { todayStart: string; weekStart: string } {
  const todayStart = `${naiveJst(now.getTime()).slice(0, 10)}T00:00:00.000`;
  return { todayStart, weekStart: naiveJst(now.getTime() - 7 * 24 * 3600_000) };
}

// ─── ホーム ─────────────────────────────────────────────────────────────

export interface HomeSummary {
  unanswered: { total: number; rows: Awaited<ReturnType<typeof computeUnansweredInbox>>['rows'] };
  friends: { count: number; addedToday: number; addedThisWeek: number };
  broadcasts: Array<{ id: string; title: string; status: string; scheduledAt: string | null; totalCount: number }>;
  /** 読めなかったカード（画面は「一部のデータを取得できませんでした」を出す） */
  failed: Array<'unanswered' | 'friends' | 'broadcasts'>;
}

async function settle<T>(work: () => Promise<T>, label: string): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    console.error(`[admin-home] ${label} failed`, error);
    return null;
  }
}

/**
 * ホームの3枚のカード。友だちの追加数は、新しい順の100件から数える概算にせず SQL で数える。
 * 予約中・送信中の一斉配信は予約日時の昇順で5件。
 */
export async function loadHomeSummary(accountId: string, now: Date = new Date()): Promise<HomeSummary> {
  const { todayStart, weekStart } = friendAddWindows(now);
  const [unanswered, friends, broadcasts] = await Promise.all([
    settle(() => computeUnansweredInbox({ account: accountId, pageSize: 3 }), 'unanswered'),
    settle(async () => {
      const count = await countFriends(accountId);
      const row = await db.get<{ today: number; week: number }>(sql`
        SELECT COALESCE(SUM(CASE WHEN created_at >= ${todayStart} THEN 1 ELSE 0 END), 0) AS today,
               COALESCE(SUM(CASE WHEN created_at >= ${weekStart} THEN 1 ELSE 0 END), 0) AS week
          FROM friends WHERE line_account_id = ${accountId} AND created_at >= ${weekStart}`);
      return { count, addedToday: Number(row?.today ?? 0), addedThisWeek: Number(row?.week ?? 0) };
    }, 'friends'),
    settle(async () => {
      const rows = (await listBroadcasts(accountId)).filter((b) => b.status === 'scheduled' || b.status === 'sending');
      rows.sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''));
      return rows.slice(0, 5).map((row) => {
        const b = serializeBroadcast(row);
        return { id: b.id, title: b.title, status: b.status, scheduledAt: b.scheduledAt, totalCount: b.totalCount ?? 0 };
      });
    }, 'broadcasts'),
  ]);
  const failed: HomeSummary['failed'] = [];
  if (!unanswered) failed.push('unanswered');
  if (!friends) failed.push('friends');
  if (!broadcasts) failed.push('broadcasts');
  return {
    unanswered: unanswered ? { total: unanswered.total, rows: unanswered.rows } : { total: 0, rows: [] },
    friends: friends ?? { count: 0, addedToday: 0, addedThisWeek: 0 },
    broadcasts: broadcasts ?? [],
    failed,
  };
}

/** 選択中のアカウントの、LINE から読む配信の状態（ブロック数と前日比、プランの残り）。LINE を呼ぶ */
export async function loadAccountDeliveryHealth(accountId: string): Promise<DeliveryHealthAccount | null> {
  const health = await getDeliveryHealth();
  return health.accounts.find((a) => a.lineAccountId === accountId) ?? null;
}

// ─── 友だちとアカウント ─────────────────────────────────────────────────

/**
 * 友だちが選択中のアカウントのものか。アカウントの無い古い行（line_account_id が NULL）は、どのアカウントからも見せる。
 * 友だちが居なければ null。
 */
export async function friendInAccount(friendId: string, accountId: string | null) {
  const friend = await getFriendById(friendId);
  if (!friend) return null;
  if (friend.lineAccountId && accountId && friend.lineAccountId !== accountId) return null;
  return friend;
}

/**
 * 選択中のアカウントに無い友だちが、別の有効なアカウントの友だちなら、そのアカウントを返す。
 * 通知や外からのリンクで開いた会話を、アカウントを切り替えて開けるようにするために使う。
 */
export async function friendOtherAccount(friendId: string, accountId: string): Promise<{ id: string; name: string } | null> {
  const friend = await getFriendById(friendId);
  if (!friend?.lineAccountId || friend.lineAccountId === accountId) return null;
  const accounts = await listShellAccounts();
  const other = accounts.find((a) => a.id === friend.lineAccountId);
  return other ? { id: other.id, name: other.name } : null;
}

// ─── 個別チャットの新着の確認 ──────────────────────────────────────────────

export interface ChatVersions {
  /** 一覧が変わったか（アカウントの最新のメッセージの時刻と、chats の最新の更新） */
  list: string;
  /** 開いている会話が変わったか（その友だちの最新のメッセージと件数、chats の行の更新） */
  thread: string | null;
}

/**
 * 画面の自動更新に使う、小さな版の文字列。値そのものに意味は無く、前と違えば読み直す。
 * 1回の確認は SQL 2〜3本（索引 idx_messages_log_created_at、idx_messages_log_friend_id、idx_chats_friend_unique を使う）。
 */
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

// ─── 友だちの詳細（友だち管理の詳細画面と、個別チャットの右の欄） ──────────────────

export interface FriendPanelMileage {
  programName: string;
  available: number;
  pending: number;
  history: Array<{ id: string; amount: number; reason: string; status: string; occurredAt: string }>;
}

/** 友だち1人の詳細（プロフィール、タグ、フォームの回答、マイル、対応状況とメモ）。LINE は呼ばない */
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

/** 友だちに表示中のリッチメニュー。LINE を呼ぶので、画面が求めたときだけ使う。失敗は null と文 */
export async function loadFriendRichMenu(friendId: string): Promise<{ ok: true; id: string | null; name: string | null; isDefault: boolean } | { ok: false }> {
  try {
    return { ok: true, ...(await getFriendRichMenu(friendId)) };
  } catch (error) {
    console.error('[admin-friend] rich menu failed', error);
    return { ok: false };
  }
}
