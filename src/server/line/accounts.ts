import { friends, lineAccounts } from '@schema';
import { and, db, eq, ne, isNotNull } from 'void/db';
import { env } from 'void/env';
import { LineClient } from './client';
import { LineSenderError } from './errors';

export type LineAccountRow = typeof lineAccounts.$inferSelect;

export interface ResolvedSender {
  client: LineClient;
  lineAccountId: string | null;
  account: LineAccountRow | null;
}

function usable(account: LineAccountRow | null | undefined): account is LineAccountRow {
  return Boolean(account && account.isActive === 1 && account.channelAccessToken?.trim());
}

export async function getLineAccount(id: string): Promise<LineAccountRow | null> {
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, id)).limit(1);
  return row ?? null;
}

export async function resolveDefaultLineAccount(): Promise<LineAccountRow | null> {
  try {
    const rows = await db
      .select()
      .from(lineAccounts)
      .where(and(eq(lineAccounts.isActive, 1), isNotNull(lineAccounts.channelAccessToken), ne(lineAccounts.channelAccessToken, '')))
      .limit(2);
    if (rows.length === 1 && rows[0]!.channelAccessToken) return rows[0]!;
  } catch {
  }
  return null;
}

export async function resolveSenderForFriend(friend: { lineAccountId: string | null }): Promise<ResolvedSender> {
  const account = friend.lineAccountId ? await getLineAccount(friend.lineAccountId) : await resolveDefaultLineAccount();
  if (friend.lineAccountId && !usable(account)) {
    throw new LineSenderError('LINE account credentials are unavailable');
  }
  const token = account?.channelAccessToken || env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token?.trim()) throw new LineSenderError('LINE account credentials are unavailable');
  return { client: new LineClient(token), lineAccountId: account?.id ?? null, account: account ?? null };
}

export async function resolveSenderForFriendId(
  friendId: string,
): Promise<(ResolvedSender & { friend: typeof friends.$inferSelect }) | null> {
  const [friend] = await db.select().from(friends).where(eq(friends.id, friendId)).limit(1);
  if (!friend) return null;
  return { ...(await resolveSenderForFriend(friend)), friend };
}

export async function resolveBroadcastSender(lineAccountId: string | null): Promise<ResolvedSender> {
  try {
    if (lineAccountId != null) {
      const account = await getLineAccount(lineAccountId);
      if (!usable(account)) {
        throw new LineSenderError('送信元アカウントが見つからないか、無効・未設定です。アカウント設定を確認してください。');
      }
      return { client: new LineClient(account.channelAccessToken), lineAccountId: account.id, account };
    }
    const [registered] = await db.select({ id: lineAccounts.id }).from(lineAccounts).limit(1);
    if (registered) throw new LineSenderError('送信元が未指定のため停止しました。送信元と配信状況を確認してください。');
    return { client: new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN), lineAccountId: null, account: null };
  } catch (error) {
    if (error instanceof LineSenderError) throw error;
    throw new LineSenderError('送信元情報を確認できないため、配信を停止しました。時間をおいて確認してください。');
  }
}

export function clientForAccount(account: Pick<LineAccountRow, 'channelAccessToken'>): LineClient {
  return new LineClient(account.channelAccessToken);
}
