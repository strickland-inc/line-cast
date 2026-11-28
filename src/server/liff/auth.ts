// LIFF・LINE ログインのトークンの検証。
// 予約・イベント・ウェビナーの LIFF もここを import して使う。
import { lineAccounts } from '@schema';
import { db, isNotNull } from 'void/db';
import { env } from 'void/env';
import { getLoginProfile, verifyAccessToken, verifyIdToken, type VerifiedIdToken } from '../line';

export type LineAccountRow = typeof lineAccounts.$inferSelect;

/**
 * ID トークンの照会に使う LINE ログインのチャネル。env の LINE_LOGIN_CHANNEL_ID を先頭に、
 * line_accounts.login_channel_id を登録順に足す。空と重複は外す
 * （未設定のまま `client_id=undefined` で照会しない）。
 */
export async function loginChannelCandidates(): Promise<string[]> {
  const rows = await db
    .select({ loginChannelId: lineAccounts.loginChannelId })
    .from(lineAccounts)
    .where(isNotNull(lineAccounts.loginChannelId));
  const ids = [env.LINE_LOGIN_CHANNEL_ID, ...rows.map((r) => r.loginChannelId)]
    .map((v) => v?.trim() ?? '')
    .filter(Boolean);
  return [...new Set(ids)];
}

export interface VerifiedLiffCaller {
  /** LINE のユーザー ID（ID トークンの sub） */
  lineUserId: string;
  /** 照会が通った LINE ログインのチャネル ID */
  loginChannelId: string;
  /** そのチャネルを login_channel_id に持つアカウント。env のチャネルで通ったときは null */
  account: LineAccountRow | null;
  verified: VerifiedIdToken;
}

/**
 * ID トークンを候補のチャネルで順に照会する（`POST /oauth2/v2.1/verify`）。最初に通ったものを返す。
 * どれも通らなければ null。アカウントが N 個なら最大 N+1 回 LINE を呼ぶ。
 */
export async function verifyLiffIdToken(idToken: string | null | undefined): Promise<VerifiedLiffCaller | null> {
  const token = idToken?.trim();
  if (!token) return null;
  for (const channelId of await loginChannelCandidates()) {
    const verified = await verifyIdToken(token, channelId);
    if (!verified) continue;
    const account = await accountByLoginChannel(channelId);
    return { lineUserId: verified.sub, loginChannelId: channelId, account, verified };
  }
  return null;
}

/** `Authorization: Bearer <ID トークン>` を確かめて LINE のユーザー ID を返す */
export async function verifyCallerLineUserId(authHeader: string | null | undefined): Promise<string | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  return (await verifyLiffIdToken(authHeader.slice('Bearer '.length)))?.lineUserId ?? null;
}

/** Bearer の ID トークンを確かめ、通ったチャネルとアカウントも返す */
export async function verifyCallerFromHeader(authHeader: string | null | undefined): Promise<VerifiedLiffCaller | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  return verifyLiffIdToken(authHeader.slice('Bearer '.length));
}

/**
 * LINE ログインのアクセストークンから LINE のユーザー ID を得る。
 * 1. `GET /oauth2/v2.1/verify?access_token=` が通る
 * 2. 応答の client_id が自社の LINE ログインのチャネル（候補）に入っている
 * 3. `GET /v2/profile` で userId を取る
 * どれかが通らなければ null。
 */
export async function verifyLineAccessToken(accessToken: string | null | undefined): Promise<{ lineUserId: string; clientId: string; displayName: string } | null> {
  const token = accessToken?.trim();
  if (!token) return null;
  const verified = await verifyAccessToken(token);
  if (!verified) return null;
  const candidates = await loginChannelCandidates();
  if (!candidates.includes(String(verified.client_id))) return null;
  const profile = await getLoginProfile(token);
  if (!profile?.userId) return null;
  return { lineUserId: profile.userId, clientId: String(verified.client_id), displayName: profile.displayName };
}

async function accountByLoginChannel(channelId: string): Promise<LineAccountRow | null> {
  const rows = await db.select().from(lineAccounts).where(isNotNull(lineAccounts.loginChannelId));
  return rows.find((r) => r.loginChannelId === channelId) ?? null;
}
