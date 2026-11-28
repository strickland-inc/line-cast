// LIFF（予約・イベント・ウェビナー）の本人確認。`Authorization: Bearer <LINE の ID トークン>` を
// LINE の verify API（src/server/line の verifyIdTokenForChannels）に照会し、LINE の userId を返す。
//
// 候補のチャネルは用途で2通りある（line-harness-oss の検証に合わせる）。
// - narrow（イベント・ウェビナー）: env LINE_LOGIN_CHANNEL_ID と各アカウントの login_channel_id
// - wide（サロン予約）: 上に加えて channel_id、liff_id の `-` より前
// 検証前のトークンから取り出した aud は候補にしない。どのチャネル宛てのトークンでも通ってしまうため。
// 代わりに env の LIFF_URL・VITE_LIFF_ID の LIFF ID の前半を候補に足す。
import { friends, lineAccounts } from '@schema';
import { and, db, eq } from 'void/db';
import { env } from 'void/env';
import { verifyIdTokenForChannels } from '../line';

export type LiffVerifyScope = 'narrow' | 'wide';

export type LineAccountRow = typeof lineAccounts.$inferSelect;
export type FriendRow = typeof friends.$inferSelect;

export function bearerIdToken(header: string | undefined | null): string | null {
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

function liffIdPrefix(value: string | null | undefined): string | null {
  if (!value) return null;
  // https://liff.line.me/<channel>-<random> か、<channel>-<random> そのもの
  const id = value.replace(/^https:\/\/liff\.line\.me\//, '').split(/[/?#]/)[0] ?? '';
  const prefix = id.split('-')[0];
  return prefix && /^\d+$/.test(prefix) ? prefix : null;
}

/** 照会するチャネル ID の候補（重複なし） */
export async function liffChannelCandidates(scope: LiffVerifyScope): Promise<string[]> {
  const out: string[] = [];
  const push = (value: string | null | undefined) => {
    if (value && !out.includes(value)) out.push(value);
  };
  push(env.LINE_LOGIN_CHANNEL_ID);
  const rows = await db
    .select({ loginChannelId: lineAccounts.loginChannelId, channelId: lineAccounts.channelId, liffId: lineAccounts.liffId })
    .from(lineAccounts);
  for (const row of rows) {
    push(row.loginChannelId);
    if (scope === 'wide') {
      push(row.channelId);
      push(liffIdPrefix(row.liffId));
    }
  }
  if (scope === 'wide') {
    push(liffIdPrefix(env.LIFF_URL));
    push(liffIdPrefix(env.VITE_LIFF_ID));
  }
  return out;
}

/** ID トークンを照会して LINE の userId を返す。通らなければ null（呼び出し側が 401 を返す） */
export async function verifyLiffCaller(authHeader: string | undefined | null, scope: LiffVerifyScope): Promise<string | null> {
  const idToken = bearerIdToken(authHeader);
  if (!idToken) return null;
  const verified = await verifyIdTokenForChannels(idToken, await liffChannelCandidates(scope));
  return verified?.sub ?? null;
}

export async function resolveLiffAccount(liffId: string | undefined | null): Promise<LineAccountRow | null> {
  if (!liffId) return null;
  const [row] = await db
    .select()
    .from(lineAccounts)
    .where(and(eq(lineAccounts.liffId, liffId), eq(lineAccounts.isActive, 1)))
    .limit(1);
  return row ?? null;
}

/**
 * アカウントの中の友だち（`line_user_id` と `line_account_id` の両方が一致する行）。
 * line_account_id が NULL の古い行は、どのアカウントのものか分からないので使わない。
 */
export async function friendInAccount(lineUserId: string, lineAccountId: string): Promise<FriendRow | null> {
  const [row] = await db
    .select()
    .from(friends)
    .where(and(eq(friends.lineUserId, lineUserId), eq(friends.lineAccountId, lineAccountId)))
    .limit(1);
  return row ?? null;
}
