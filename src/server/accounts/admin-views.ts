import { friendScenarios, friends } from '@schema';
import { and, asc, count, db, eq, or, sql } from 'void/db';
import { LineClient } from '../line';
import { getFollowerImportState, type FollowerImportState } from './follower-import';
import { listLineAccountRows } from './line-accounts';
import { serializeLineAccount, type SerializedLineAccount } from './serialize';
import { countAccountMonthlyMessages } from './stats';
import { listTestRecipients, type TestRecipient } from './settings';

export interface AdminAccountItem extends SerializedLineAccount {
  hasLoginChannelSecret: boolean;
  stats: { friendCount: number; activeScenarios: number; messagesThisMonth: number };
  followerImport: FollowerImportState;
  testRecipients: TestRecipient[];
}

export async function listAccountsForAdmin(): Promise<AdminAccountItem[]> {
  const rows = await listLineAccountRows();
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
