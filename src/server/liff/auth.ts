import { lineAccounts } from '@schema';
import { db, isNotNull } from 'void/db';
import { env } from 'void/env';
import { getLoginProfile, verifyAccessToken, verifyIdToken, type VerifiedIdToken } from '../line';

export type LineAccountRow = typeof lineAccounts.$inferSelect;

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
  lineUserId: string;
  loginChannelId: string;
  account: LineAccountRow | null;
  verified: VerifiedIdToken;
}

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

export async function verifyCallerLineUserId(authHeader: string | null | undefined): Promise<string | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  return (await verifyLiffIdToken(authHeader.slice('Bearer '.length)))?.lineUserId ?? null;
}

export async function verifyCallerFromHeader(authHeader: string | null | undefined): Promise<VerifiedLiffCaller | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  return verifyLiffIdToken(authHeader.slice('Bearer '.length));
}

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
