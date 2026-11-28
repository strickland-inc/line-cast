// tag_change の送信元アカウントの決め方。
// タグが変わった友だちのアカウントが正。関係の無い env や既定のトークンに落とさない。
import { friends, lineAccounts } from '@schema';
import { db, eq } from 'void/db';
import { resolveDefaultLineAccount, type LineAccountRow } from '../line/accounts';

export async function getLineAccountByChannelId(channelId: string): Promise<LineAccountRow | null> {
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.channelId, channelId)).limit(1);
  return row ?? null;
}

export interface TagEventAccount {
  /** イベントの lineAccountId に入れる値 */
  accountId: string | null;
  /** そのアカウントが有効でトークンがあれば、そのトークン */
  accessToken?: string;
}

/**
 * - 友だちに line_account_id があればそれ。指定と違えば例外
 * - 無ければ、指定のアカウント → `fallbackChannelId` のアカウント → 有効なアカウントがちょうど1つならそれ
 * - `fallbackChannelId` を渡したのに行が無ければ例外
 */
export async function resolveTagEventAccount(
  friendId: string,
  requestedAccountId?: string | null,
  fallbackChannelId?: string | null,
): Promise<TagEventAccount> {
  const [friend] = await db.select({ lineAccountId: friends.lineAccountId }).from(friends).where(eq(friends.id, friendId)).limit(1);
  if (!friend) throw new Error('Tag event friend not found');
  if (friend.lineAccountId && requestedAccountId && friend.lineAccountId !== requestedAccountId) {
    throw new Error('Tag event account does not match the target friend');
  }
  const accountId = friend.lineAccountId ?? requestedAccountId ?? null;
  let account: LineAccountRow | null;
  if (accountId) {
    const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, accountId)).limit(1);
    account = row ?? null;
  } else if (fallbackChannelId) {
    account = await getLineAccountByChannelId(fallbackChannelId);
    if (!account) throw new Error('Tag event account channel not found');
  } else {
    account = await resolveDefaultLineAccount();
  }
  return {
    accountId: accountId ?? account?.id ?? null,
    accessToken: account?.isActive && account.channelAccessToken?.trim() ? account.channelAccessToken : undefined,
  };
}
