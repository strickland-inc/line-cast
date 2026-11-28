// 管理画面 /admin/accounts が読むもの。一覧の集計は DB だけで作り、LINE の bot のプロフィールは別の関数に分けた
// （ページは defer で読み、action のたびに LINE を呼び直さない）。項目は GET /api/line-accounts と同じ。
import { friendScenarios, friends } from '@schema';
import { and, asc, count, db, eq, or, sql } from 'void/db';
import { LineClient } from '../line';
import { getFollowerImportState, type FollowerImportState } from './follower-import';
import { listLineAccountRows } from './line-accounts';
import { serializeLineAccount, type SerializedLineAccount } from './serialize';
import { countAccountMonthlyMessages } from './stats';
import { listTestRecipients, type TestRecipient } from './settings';

export interface AdminAccountItem extends SerializedLineAccount {
  /** Login のチャネル secret が入っているか（値は出さない） */
  hasLoginChannelSecret: boolean;
  stats: { friendCount: number; activeScenarios: number; messagesThisMonth: number };
  followerImport: FollowerImportState;
  testRecipients: TestRecipient[];
}

/** 全アカウント（無効も含む）を表示順で。統計・既存友だち移行の状態・テスト送信先つき。LINE は呼ばない */
export async function listAccountsForAdmin(): Promise<AdminAccountItem[]> {
  const rows = await listLineAccountRows();
  // アカウントごとに順に読む（全部を同時に投げると、ローカルの D1 が同時の問い合わせの多さで落ちた）
  const items: AdminAccountItem[] = [];
  for (const row of rows) {
    const [friendRows, scenarioRows, messagesThisMonth, followerImport, testRecipients] = await Promise.all([
      db.select({ n: count() }).from(friends).where(and(eq(friends.isFollowing, 1), eq(friends.lineAccountId, row.id))),
      db
        .select({ n: count() })
        .from(friendScenarios)
        .innerJoin(friends, eq(friends.id, friendScenarios.friendId))
        .where(and(eq(friendScenarios.status, 'active'), eq(friends.lineAccountId, row.id))),
      countAccountMonthlyMessages(row.id),
      getFollowerImportState(row.id),
      listTestRecipients(row.id),
    ]);
      const { lockToken: _lock, lockUntil: _until, ...importState } = followerImport;
    items.push({
      ...serializeLineAccount(row),
      hasLoginChannelSecret: Boolean(row.loginChannelSecret),
      stats: {
        friendCount: friendRows[0]?.n ?? 0,
        activeScenarios: scenarioRows[0]?.n ?? 0,
        messagesThisMonth,
      },
      followerImport: importState,
      testRecipients,
    });
  }
  return items;
}

export interface BotProfile {
  displayName: string | null;
  pictureUrl: string | null;
  basicId: string | null;
}

/** 各アカウントの LINE の bot のプロフィール（表示名・アイコン・basicId）。失敗したアカウントは空（一覧を止めない） */
export async function fetchBotProfiles(): Promise<Record<string, BotProfile>> {
  const rows = await listLineAccountRows();
  const entries = await Promise.all(
    rows.map(async (row): Promise<[string, BotProfile]> => {
      try {
        const info = await new LineClient(row.channelAccessToken).getBotInfo();
        return [row.id, { displayName: info?.displayName ?? null, pictureUrl: info?.pictureUrl ?? null, basicId: info?.basicId ?? null }];
      } catch {
        return [row.id, { displayName: null, pictureUrl: null, basicId: null }];
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** テスト送信先の候補。そのアカウントの友だちを、表示名か LINE の userId の一部で 10 人まで（GET /api/friends?search= と同じ範囲） */
export async function searchRecipientCandidates(lineAccountId: string, query: string): Promise<TestRecipient[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  return db
    .select({ id: friends.id, displayName: friends.displayName, pictureUrl: friends.pictureUrl })
    .from(friends)
    .where(
      and(
        eq(friends.lineAccountId, lineAccountId),
        or(sql`${friends.displayName} LIKE ${pattern} ESCAPE '\\'`, sql`${friends.lineUserId} LIKE ${pattern} ESCAPE '\\'`),
      ),
    )
    .orderBy(asc(friends.displayName))
    .limit(10);
}
