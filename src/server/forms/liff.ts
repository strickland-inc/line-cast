// LIFF から呼ぶフォームのルートの本人確認。
// `Authorization: Bearer <LINE の ID トークン>` を、env の LINE_LOGIN_CHANNEL_ID と各アカウントの
// login_channel_id（is_active を見ない、重複は除く）で順に LINE に照会する。body のユーザー ID は受けない。
import { lineAccounts } from '@schema';
import { db, isNotNull } from 'void/db';
import { env } from 'void/env';
import { verifyIdTokenForChannels } from '../line/login';

export async function loginChannelCandidates(): Promise<string[]> {
  const rows = await db.select({ channelId: lineAccounts.loginChannelId }).from(lineAccounts).where(isNotNull(lineAccounts.loginChannelId));
  const candidates: string[] = [];
  if (env.LINE_LOGIN_CHANNEL_ID) candidates.push(env.LINE_LOGIN_CHANNEL_ID);
  for (const row of rows) if (row.channelId && !candidates.includes(row.channelId)) candidates.push(row.channelId);
  return candidates;
}

/** 呼び出した人の LINE のユーザー ID。トークンが無いか、どのチャネルでも通らなければ null */
export async function verifyCallerLineUserId(authorization: string | undefined | null): Promise<string | null> {
  if (!authorization || !authorization.startsWith('Bearer ')) return null;
  const idToken = authorization.slice('Bearer '.length).trim();
  if (!idToken) return null;
  const verified = await verifyIdTokenForChannels(idToken, await loginChannelCandidates());
  return verified?.sub ?? null;
}
